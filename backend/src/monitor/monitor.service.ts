import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

import { CONFIG } from '../config';
import { MetricsRecorder } from '../infrastructure/metrics/metrics';
import { ValkeyService } from '../infrastructure/valkey/valkey.service';
import { TokenService } from '../token/token.service';
import { TokenMetadataService } from '../token/token-metadata.service';
import { MonitorFeedToken, PumpPortalEvent } from '../types/monitor';
import { ensureProtocol } from '../utils/url';
import { MonitorFilterService } from './monitor-filter.service';
import { MonitorSnapshotService } from './monitor-snapshot.service';
import { MonitorStateService } from './monitor-state.service';
import { MonitoredTokenRepository } from './monitored-token.repository';
import { PumpPortalService } from './pump-portal.service';
import { SolPriceService } from './sol-price.service';
import { TradeWatcherService } from './trade-watcher.service';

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

  private inFlightCount = 0;

  /** Pending events waiting for a free slot. */
  private readonly queue: PumpPortalEvent[] = [];

  /** Throttle stats broadcasts to 1/sec max. */
  private statsBroadcastPending = false;

  constructor(
    private readonly pumpPortal: PumpPortalService,
    private readonly tokenMetadata: TokenMetadataService,
    private readonly filterService: MonitorFilterService,
    private readonly valkey: ValkeyService,
    private readonly solPrice: SolPriceService,
    private readonly tradeWatcher: TradeWatcherService,
    private readonly monitorState: MonitorStateService,
    private readonly tokenService: TokenService,
    private readonly statusRepo: MonitoredTokenRepository,
    private readonly snapshot: MonitorSnapshotService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!CONFIG.monitor.enabled) {
      this.logger.log('Monitor disabled (MONITOR_ENABLED=false)');
      return;
    }

    // Register what happens when this replica becomes the leader
    this.monitorState.onBecomeLeader(() => void this.onBecomeLeader());

    // Try to acquire the leader lock
    const acquired = await this.monitorState.tryAcquireLeader();
    if (!acquired) {
      this.logger.log('Another replica is the leader — serving WebSocket clients only');
    }
  }

  /** Called when this replica acquires the leader lock. */
  private async onBecomeLeader(): Promise<void> {
    this.logger.log('This replica is the monitor leader — starting pipeline');

    this.pumpPortal.token$.subscribe((event) => this.handleEvent(event));

    // Clear stale mcap cache from previous leader, then rebuild watchlist from DB
    await this.monitorState.clearMcapCache();
    await this.tradeWatcher.rebuildFromDb();

    await this.solPrice.start();
    this.tradeWatcher.start();
    this.snapshot.start();
    this.pumpPortal.connect();
  }

  /** Handles a raw PumpPortal event — queues if at capacity, drops if queue is full. */
  private handleEvent(event: PumpPortalEvent): void {
    void this.monitorState.incrementStat('totalLaunched');
    this.scheduleStatsBroadcast();

    if (this.inFlightCount < CONFIG.monitor.maxInFlight) {
      void this.processEvent(event);
    } else if (this.queue.length < CONFIG.monitor.maxQueueSize) {
      this.queue.push(event);
      this.metrics.setMonitorQueueDepth(this.queue.length);
    } else {
      this.metrics.incMonitorEventDropped();
    }
  }

  private drainQueue(): void {
    if (this.queue.length === 0) return;
    /* v8 ignore next -- defensive: unreachable since inFlightCount is decremented before drainQueue */
    if (this.inFlightCount >= CONFIG.monitor.maxInFlight) return;

    const next = this.queue.shift()!;
    this.metrics.setMonitorQueueDepth(this.queue.length);
    void this.processEvent(next);
  }

  private async processEvent(event: PumpPortalEvent): Promise<void> {
    this.inFlightCount++;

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
      const dedupKey = this.buildDedupKey(token.websiteUrl);
      const isNew = await this.valkey.setNx(dedupKey, true, CONFIG.monitor.dedupTtlSeconds);
      if (!isNew) return;

      // Count as utility detection
      await this.monitorState.incrementStat('utilityDetected');
      this.scheduleStatsBroadcast();

      // Persist to DB — save token metadata + monitor status
      await this.persistToken(token);

      // Broadcast to all replicas via Pub/Sub
      await this.monitorState.publish({ type: 'token', data: { ...token, status: 'monitoring' } });

      // Start watching trade activity for this token
      this.tradeWatcher.watch(token);

      this.logger.log(
        `[Monitor] Match: ${token.symbol} — ${token.websiteUrl} — @${token.twitterHandle ?? 'community'}`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`[Monitor] Error processing ${event.mint}: ${message}`);
    } finally {
      this.inFlightCount--;
      this.drainQueue();
    }
  }

  /** Saves a filtered token to the `tokens` table + creates a `monitor_token_status` row. */
  private async persistToken(token: MonitorFeedToken): Promise<void> {
    // TODO: should these happen in a single transaction?
    await this.tokenService.saveMonitoredToken({
      address: token.address,
      symbol: token.symbol,
      name: token.name,
      image: token.image,
      website: token.websiteUrl,
      twitterUrl: token.twitterUrl,
      twitterHandle: token.twitterHandle,
    });

    await this.statusRepo.create(token.address);
  }

  /** Broadcasts stats at most once per second. */
  private scheduleStatsBroadcast(): void {
    if (this.statsBroadcastPending) return;
    this.statsBroadcastPending = true;

    setTimeout(async () => {
      this.statsBroadcastPending = false;
      const [allTime, today] = await Promise.all([this.monitorState.getStats(), this.monitorState.getTodayStats()]);
      await this.monitorState.publish({ type: 'stats', data: { allTime, today } });
    }, 1000).unref();
  }

  private buildDedupKey(url: string): string {
    try {
      const parsed = new URL(ensureProtocol(url));
      const domain = parsed.hostname.replace(/^www\./, '').toLowerCase();
      return `monitor:seen:${domain}`;
    } catch {
      return `monitor:seen:${url.toLowerCase()}`;
    }
  }
}
