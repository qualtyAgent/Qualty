import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Subscription } from 'rxjs';

import { CONFIG } from '../config';
import { BoundedQueue } from '../infrastructure/bounded-queue';
import { MetricsRecorder } from '../infrastructure/metrics/metrics';
import { ValkeyService } from '../infrastructure/valkey/valkey.service';
import { MonitorPersistenceService } from '../monitor-persistence';
import { TokenService } from '../token/token.service';
import { TokenMetadataService } from '../token/token-metadata.service';
import { MonitorFeedToken, PumpPortalEvent } from '../types/monitor';
import { MonitoredTokenStatus } from '../types/monitor-status';
import { ensureProtocol } from '../utils/url';
import { VerificationPipelineService } from '../verification-pipeline/verification-pipeline.service';
import { LeaderElectionService } from './leader-election.service';
import { McapCacheService } from './mcap-cache.service';
import { MonitorFilterService } from './monitor-filter.service';
import { MonitorPubSubService } from './monitor-pubsub.service';
import { MonitorStatsService } from './monitor-stats.service';
import { PumpPortalService } from './pump-portal.service';
import { SnapshotRuntime } from './runtimes/snapshot.runtime';
import { SolPriceRuntime } from './runtimes/sol-price.runtime';
import { TradeWatcherRuntime } from './runtimes/trade-watcher.runtime';

// ── Leader runtime ───────────────────────────────────────────────────

/** Sentinel error thrown when a stale handler detects leadership changed. */
class StaleSessionError extends Error {}

/** Dependencies injected into each MonitorLeaderRuntime instance. */
interface MonitorLeaderRuntimeDeps {
  pumpPortal: PumpPortalService;
  monitorStats: MonitorStatsService;
  monitorPubSubService: MonitorPubSubService;
  mcapCache: McapCacheService;
  persistenceService: MonitorPersistenceService;
  pipeline: VerificationPipelineService;
}

/**
 * Encapsulates all state owned by a single leader term.
 *
 * Each election creates a fresh instance — counters, queue, and sub-runtimes
 * start from zero by construction. When leadership is lost, `MonitorService`
 * calls `stop()` and discards the reference, causing all leader-owned state
 * (watchlist, timers, price cache) to be garbage collected.
 */
class MonitorLeaderRuntime {
  readonly queue = new BoundedQueue(CONFIG.monitor.maxInFlight, CONFIG.monitor.maxQueueSize);
  tokenSubscription: Subscription | null = null;
  statsBroadcastPending = false;
  private stopped = false;

  readonly solPrice: SolPriceRuntime;
  readonly tradeWatcher: TradeWatcherRuntime;
  readonly snapshot: SnapshotRuntime;

  constructor(private readonly deps: MonitorLeaderRuntimeDeps) {
    this.solPrice = new SolPriceRuntime();
    this.tradeWatcher = new TradeWatcherRuntime(
      deps.pumpPortal,
      this.solPrice,
      deps.monitorStats,
      deps.monitorPubSubService,
      deps.mcapCache,
      deps.persistenceService,
      deps.pipeline,
    );
    this.snapshot = new SnapshotRuntime(deps.monitorStats, deps.persistenceService);
  }

  /** Starts all sub-runtimes and connects to PumpPortal. */
  async start(): Promise<void> {
    await this.deps.mcapCache.clearMcapCache();
    if (this.stopped) return;

    await this.tradeWatcher.rebuildFromDb();
    if (this.stopped) return;

    await this.solPrice.start();
    if (this.stopped) return;

    this.tradeWatcher.start();
    this.snapshot.start();
    this.deps.pumpPortal.connect();
  }

  /** Stops all sub-runtimes and disconnects PumpPortal. */
  stop(): void {
    this.stopped = true;
    this.tokenSubscription?.unsubscribe();
    this.tokenSubscription = null;
    this.queue.clear();
    this.deps.pumpPortal.disconnect();
    this.solPrice.stop();
    this.tradeWatcher.stop();
    this.snapshot.stop();
  }
}

// ── Service ─────────────────────────────────────────────────────────

/**
 * Orchestrates the monitor pipeline: PumpPortal events -> IPFS metadata fetch ->
 * filter -> dedup -> persist to DB -> broadcast via Pub/Sub -> trade watching.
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

  /** Current leader runtime — `null` when this replica is a follower. */
  private session: MonitorLeaderRuntime | null = null;

  constructor(
    private readonly pumpPortal: PumpPortalService,
    private readonly tokenMetadata: TokenMetadataService,
    private readonly filterService: MonitorFilterService,
    private readonly valkey: ValkeyService,
    private readonly leaderElection: LeaderElectionService,
    private readonly monitorStats: MonitorStatsService,
    private readonly monitorPubSubService: MonitorPubSubService,
    private readonly mcapCache: McapCacheService,
    private readonly tokenService: TokenService,
    private readonly persistenceService: MonitorPersistenceService,
    private readonly pipeline: VerificationPipelineService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!CONFIG.monitor.enabled) {
      this.logger.log('Monitor disabled (MONITOR_ENABLED=false)');
      return;
    }

    // Register what happens when this replica becomes or loses leadership
    this.leaderElection.onBecomeLeader(() => void this.onBecomeLeader());
    this.leaderElection.onLoseLeadership(() => this.onLoseLeadership());

    // Try to acquire the leader lock
    const acquired = await this.leaderElection.tryAcquireLeader();
    if (!acquired) {
      this.logger.log('Another replica is the leader — serving WebSocket clients only');
    }
  }

  /** Throws if the given session is no longer the active leader session. */
  private assertCurrentSession(session: MonitorLeaderRuntime): void {
    if (this.session !== session) throw new StaleSessionError();
  }

  // ── Leader lifecycle ────────────────────────────────────────────────

  /** Called when this replica acquires the leader lock. */
  private async onBecomeLeader(): Promise<void> {
    this.logger.log('This replica is the monitor leader — starting pipeline');

    const session = new MonitorLeaderRuntime({
      pumpPortal: this.pumpPortal,
      monitorStats: this.monitorStats,
      monitorPubSubService: this.monitorPubSubService,
      mcapCache: this.mcapCache,
      persistenceService: this.persistenceService,
      pipeline: this.pipeline,
    });
    this.session = session;

    session.queue.onDrain = () => this.metrics.setMonitorQueueDepth(session.queue.size);
    session.tokenSubscription = this.pumpPortal.token$.subscribe((event) => this.handleEvent(event));

    await session.start();
  }

  /** Called when this replica loses the leader lock. Tears down all leader-owned work. */
  private onLoseLeadership(): void {
    this.logger.warn('Leadership lost — tearing down leader pipeline');

    const session = this.session;
    this.session = null;

    session?.stop();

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

    void this.monitorStats.incrementStat('totalLaunched');
    this.scheduleStatsBroadcast(session);

    const accepted = session.queue.add(() => this.processEvent(event, session));
    if (accepted) {
      this.metrics.setMonitorQueueDepth(session.queue.size);
    } else {
      this.metrics.incMonitorEventDropped();
    }
  }

  private async processEvent(event: PumpPortalEvent, session: MonitorLeaderRuntime): Promise<void> {
    try {
      if (!event.uri) return;

      const metadata = await this.tokenMetadata.fetchFromIpfs(event.uri);
      if (!metadata) return;

      const token = this.filterService.tryBuild(event, metadata);
      if (!token) return;

      // Enrich with initial market cap from the PumpPortal creation event
      if (event.marketCapSol != null) {
        token.marketCapSol = event.marketCapSol;
        const solUsd = session.solPrice.getPrice();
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

      await this.monitorStats.incrementStat('utilityDetected');
      this.scheduleStatsBroadcast(session);
      this.assertCurrentSession(session);

      await this.persistToken(token);
      this.assertCurrentSession(session);

      await this.monitorPubSubService.publish({ type: 'token', data: { ...token, status: 'monitoring' } });
      this.assertCurrentSession(session);

      session.tradeWatcher.watch(token);

      this.logger.log(
        `[Monitor] Match: ${token.symbol} — ${token.websiteUrl} — @${token.twitterHandle ?? 'community'}`,
      );
    } catch (error) {
      if (error instanceof StaleSessionError) return;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`[Monitor] Error processing ${event.mint}: ${message}`);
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
  private scheduleStatsBroadcast(session: MonitorLeaderRuntime): void {
    if (session.statsBroadcastPending) return;
    session.statsBroadcastPending = true;

    setTimeout(async () => {
      session.statsBroadcastPending = false;
      if (this.session !== session) return;
      const [allTime, today] = await Promise.all([this.monitorStats.getStats(), this.monitorStats.getTodayStats()]);
      await this.monitorPubSubService.publish({ type: 'stats', data: { allTime, today } });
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

    const updated = await this.persistenceService.updateStatus(address, MonitoredTokenStatus.InQueue);
    if (!updated) return false;

    await this.monitorPubSubService.publish({ type: 'status_change', address, status: 'in_queue' });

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

      const updated = await this.persistenceService.updateStatus(address, MonitoredTokenStatus.NoClaims);
      if (updated) {
        await this.monitorPubSubService.publish({ type: 'status_change', address, status: 'no_claims' });
        this.logger.log(`No claims extracted for ${address} on retry — marked as no_claims`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Retry pipeline failed for ${address}: ${message}`);

      try {
        const failUpdated = await this.persistenceService.updateStatus(address, MonitoredTokenStatus.Failed);
        if (failUpdated) {
          await this.monitorPubSubService.publish({ type: 'status_change', address, status: 'failed' });
        }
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
