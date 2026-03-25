import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Subscription } from 'rxjs';

import { CONFIG } from '../config';
import { MetricsRecorder } from '../infrastructure/metrics/metrics';
import { ValkeyService } from '../infrastructure/valkey/valkey.service';
import { MonitorPersistenceService } from '../monitor-persistence';
import { TokenService } from '../token/token.service';
import { TokenMetadataService } from '../token/token-metadata.service';
import { MonitorFeedToken, PumpPortalEvent } from '../types/monitor';
import { MonitoredTokenStatus } from '../types/monitor-status';
import { ensureProtocol } from '../utils/url';
import { VerificationPipelineService } from '../verification-pipeline/verification-pipeline.service';
import { MonitorFilterService } from './monitor-filter.service';
import { MonitorSnapshotService } from './monitor-snapshot.service';
import { MonitorStateService } from './monitor-state.service';
import { PumpPortalService } from './pump-portal.service';
import { SolPriceService } from './sol-price.service';
import { TradeWatcherService } from './trade-watcher.service';

// ── Leader session ──────────────────────────────────────────────────

/** Sentinel error thrown when a stale handler detects leadership changed. */
class StaleSessionError extends Error {}

/**
 * Encapsulates all state owned by a single leader term.
 *
 * Each election creates a fresh instance — counters and queue start at zero
 * by construction. When leadership is lost, `this.session` is set to `null`,
 * and stale handlers holding a reference to the old session can no longer
 * match `this.session === session`.
 */
class LeaderSession {
  inFlightCount = 0;
  readonly queue: PumpPortalEvent[] = [];
  tokenSubscription: Subscription | null = null;
  statsBroadcastPending = false;
}

// ── Service ─────────────────────────────────────────────────────────

/**
 * Orchestrates the monitor pipeline: PumpPortal events → IPFS metadata fetch →
 * filter → dedup → persist to DB → broadcast via Pub/Sub → trade watching.
 *
 * Uses leader election — only the leader connects to PumpPortal and processes
 * the feed. All replicas serve WebSocket clients via Pub/Sub forwarding.
 *
 * Tokens are persisted to PostgreSQL (`tokens` + `monitor_token_status` tables)
 * instead of an in-memory ring buffer. The frontend reads from a REST endpoint.
 *
 * **Event queue:** When more events arrive than can be processed concurrently,
 * they're queued (configurable via `MONITOR_MAX_QUEUE_SIZE`) instead of dropped.
 * Dropped events are tracked via the `monitor_events_dropped_total` Prometheus counter.
 */
@Injectable()
export class MonitorService implements OnModuleInit {
  private readonly logger = new Logger(MonitorService.name);
  private readonly metrics = MetricsRecorder.getInstance();

  /** Current leader session — `null` when this replica is a follower. */
  private session: LeaderSession | null = null;

  constructor(
    private readonly pumpPortal: PumpPortalService,
    private readonly tokenMetadata: TokenMetadataService,
    private readonly filterService: MonitorFilterService,
    private readonly valkey: ValkeyService,
    private readonly solPrice: SolPriceService,
    private readonly tradeWatcher: TradeWatcherService,
    private readonly monitorState: MonitorStateService,
    private readonly tokenService: TokenService,
    private readonly persistenceService: MonitorPersistenceService,
    private readonly snapshot: MonitorSnapshotService,
    private readonly pipeline: VerificationPipelineService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!CONFIG.monitor.enabled) {
      this.logger.log('Monitor disabled (MONITOR_ENABLED=false)');
      return;
    }

    // Register what happens when this replica becomes or loses leadership
    this.monitorState.onBecomeLeader(() => void this.onBecomeLeader());
    this.monitorState.onLoseLeadership(() => this.onLoseLeadership());

    // Try to acquire the leader lock
    const acquired = await this.monitorState.tryAcquireLeader();
    if (!acquired) {
      this.logger.log('Another replica is the leader — serving WebSocket clients only');
    }
  }

  /** Throws if the given session is no longer the active leader session. */
  private assertCurrentSession(session: LeaderSession): void {
    if (this.session !== session) throw new StaleSessionError();
  }

  // ── Leader lifecycle ────────────────────────────────────────────────

  /** Called when this replica acquires the leader lock. */
  private async onBecomeLeader(): Promise<void> {
    this.logger.log('This replica is the monitor leader — starting pipeline');

    const session = new LeaderSession();
    this.session = session;

    session.tokenSubscription = this.pumpPortal.token$.subscribe((event) => this.handleEvent(event));

    await this.monitorState.clearMcapCache();
    await this.tradeWatcher.rebuildFromDb();

    await this.solPrice.start();
    this.tradeWatcher.start();
    this.snapshot.start();
    this.pumpPortal.connect();
  }

  /** Called when this replica loses the leader lock. Tears down all leader-owned work. */
  private onLoseLeadership(): void {
    this.logger.warn('Leadership lost — tearing down leader pipeline');

    const session = this.session;
    this.session = null;

    session?.tokenSubscription?.unsubscribe();

    this.pumpPortal.disconnect();
    this.solPrice.stop();
    this.tradeWatcher.stop();
    this.snapshot.stop();

    this.metrics.setMonitorQueueDepth(0);
  }

  // ── Event processing ────────────────────────────────────────────────

  /**
   * Handles a raw PumpPortal event — queues if at capacity, drops if queue is full.
   * This is the single session null-check point. All downstream methods
   * (`processEvent`, `drainQueue`) are only called when session is non-null.
   */
  private handleEvent(event: PumpPortalEvent): void {
    const session = this.session;
    if (!session) return;

    void this.monitorState.incrementStat('totalLaunched');
    this.scheduleStatsBroadcast(session);

    if (session.inFlightCount < CONFIG.monitor.maxInFlight) {
      void this.processEvent(event, session);
    } else if (session.queue.length < CONFIG.monitor.maxQueueSize) {
      session.queue.push(event);
      this.metrics.setMonitorQueueDepth(session.queue.length);
    } else {
      this.metrics.incMonitorEventDropped();
    }
  }

  private drainQueue(session: LeaderSession): void {
    if (session.queue.length === 0) return;
    /* v8 ignore next -- defensive: unreachable since inFlightCount is decremented before drainQueue */
    if (session.inFlightCount >= CONFIG.monitor.maxInFlight) return;

    const next = session.queue.shift()!;
    this.metrics.setMonitorQueueDepth(session.queue.length);
    void this.processEvent(next, session);
  }

  private async processEvent(event: PumpPortalEvent, session: LeaderSession): Promise<void> {
    session.inFlightCount++;

    try {
      if (!event.uri) return;

      const metadata = await this.tokenMetadata.fetchFromIpfs(event.uri);
      if (!metadata) return;

      const token = this.filterService.tryBuild(event, metadata);
      if (!token) return;

      // Enrich with initial market cap from the PumpPortal creation event
      if (event.marketCapSol != null) {
        token.marketCapSol = event.marketCapSol;
        const solUsd = this.solPrice.getPrice();
        if (solUsd !== null) {
          token.marketCapUsd = event.marketCapSol * solUsd;
        }
      }

      // Deduplicate by website domain (atomic set-if-not-exists)
      const dedupKey = buildDedupKey(token.websiteUrl);
      const isNew = await this.valkey.setNx(dedupKey, true, CONFIG.monitor.dedupTtlSeconds);
      if (!isNew) return;

      // Assert session ownership at each write boundary
      this.assertCurrentSession(session);

      await this.monitorState.incrementStat('utilityDetected');
      this.scheduleStatsBroadcast(session);
      this.assertCurrentSession(session);

      await this.persistToken(token);
      this.assertCurrentSession(session);

      await this.monitorState.publish({ type: 'token', data: { ...token, status: 'monitoring' } });
      this.assertCurrentSession(session);

      this.tradeWatcher.watch(token);

      this.logger.log(
        `[Monitor] Match: ${token.symbol} — ${token.websiteUrl} — @${token.twitterHandle ?? 'community'}`,
      );
    } catch (error) {
      if (error instanceof StaleSessionError) return;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`[Monitor] Error processing ${event.mint}: ${message}`);
    } finally {
      if (this.session === session) {
        session.inFlightCount--;
        this.drainQueue(session);
      }
    }
  }

  /** Saves a filtered token to the `tokens` table + creates a `monitor_token_status` row. */
  private async persistToken(token: MonitorFeedToken): Promise<void> {
    await this.tokenService.saveMonitoredToken({
      address: token.address,
      symbol: token.symbol,
      name: token.name,
      image: token.image,
      website: token.websiteUrl,
      twitterUrl: token.twitterUrl,
      twitterHandle: token.twitterHandle,
    });

    await this.persistenceService.createMonitoredToken(token.address);
  }

  /** Broadcasts stats at most once per second. */
  private scheduleStatsBroadcast(session: LeaderSession): void {
    if (session.statsBroadcastPending) return;
    session.statsBroadcastPending = true;

    setTimeout(async () => {
      session.statsBroadcastPending = false;
      if (this.session !== session) return;
      const [allTime, today] = await Promise.all([this.monitorState.getStats(), this.monitorState.getTodayStats()]);
      await this.monitorState.publish({ type: 'stats', data: { allTime, today } });
    }, 1000).unref();
  }

  // ── Retry ──────────────────────────────────────────────────────────

  /**
   * Retries a failed token by re-running the full verification pipeline.
   * @returns `true` if the retry was accepted, `false` if the token is not in `failed` status.
   */
  async retryFailedToken(address: string): Promise<boolean> {
    const row = await this.persistenceService.findByAddress(address);
    if (!row || row.status !== MonitoredTokenStatus.Failed) return false;

    await this.persistenceService.updateStatus(address, MonitoredTokenStatus.InQueue);
    await this.monitorState.publish({ type: 'status_change', address, status: 'in_queue' });

    void this.runRetryPipeline(address);
    return true;
  }

  private async runRetryPipeline(address: string): Promise<void> {
    try {
      const result = await this.pipeline.run(address, true);

      // Pipeline was skipped because another run is already in progress — don't touch status
      if (result.skipped) return;

      const hasClaims = result.twitterResult && result.twitterResult.claims.length > 0;
      if (hasClaims) return;

      await this.persistenceService.updateStatus(address, MonitoredTokenStatus.NoClaims);
      await this.monitorState.publish({ type: 'status_change', address, status: 'no_claims' });
      this.logger.log(`No claims extracted for ${address} on retry — marked as no_claims`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Retry pipeline failed for ${address}: ${message}`);

      try {
        await this.persistenceService.updateStatus(address, MonitoredTokenStatus.Failed);
        await this.monitorState.publish({ type: 'status_change', address, status: 'failed' });
      } catch (statusError) {
        const statusMsg = statusError instanceof Error ? statusError.message : String(statusError);
        this.logger.error(`Failed to update status for ${address}: ${statusMsg}`);
      }
    }
  }
}

// ── Helpers ──────────────────────────────────────────────────────────

const buildDedupKey = (url: string): string => {
  try {
    const parsed = new URL(ensureProtocol(url));
    const domain = parsed.hostname.replace(/^www\./, '').toLowerCase();
    return `monitor:seen:${domain}`;
  } catch {
    return `monitor:seen:${url.toLowerCase()}`;
  }
};
