import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Subscription } from 'rxjs';

import { CONFIG } from '../config';
import { BoundedQueue } from '../infrastructure/bounded-queue';
import { MetricsRecorder } from '../infrastructure/metrics/metrics';
import { ValkeyService } from '../infrastructure/valkey/valkey.service';
import { McapCacheService, MonitorPersistenceService, MonitorStatsService } from '../monitor-infrastructure';
import { TokenService } from '../token/token.service';
import { TokenMetadataService } from '../token/token-metadata.service';
import { MONITOR_BROADCAST_CHANNEL, MonitorFeedToken, PumpPortalEvent } from '../types/monitor';
import { ensureProtocol } from '../utils/url';
import { MonitorFilterService } from './monitor-filter.service';
import { MonitorHttpClientService } from './monitor-http-client.service';
import { PumpPortalService } from './pump-portal.service';
import { SnapshotRuntime } from './runtimes/snapshot.runtime';
import { SolPriceRuntime } from './runtimes/sol-price.runtime';
import { TradeWatcherRuntime } from './runtimes/trade-watcher.runtime';

/**
 * Orchestrates the monitor pipeline: PumpPortal events -> IPFS metadata fetch ->
 * filter -> dedup -> persist to DB -> broadcast via Pub/Sub -> trade watching.
 *
 * Runs as a standalone process — no leader election needed. Connects directly
 * to PumpPortal and publishes events to Valkey Pub/Sub for the API backend
 * to forward to WebSocket clients.
 *
 * **Event queue:** When more events arrive than can be processed concurrently,
 * they're queued (configurable via `MONITOR_MAX_QUEUE_SIZE`) instead of dropped.
 * Dropped events are tracked via the `monitor_events_dropped_total` Prometheus counter.
 */
@Injectable()
export class MonitorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MonitorService.name);
  private readonly metrics = MetricsRecorder.getInstance();
  private readonly queue = new BoundedQueue(CONFIG.monitor.maxInFlight, CONFIG.monitor.maxQueueSize);

  private tokenSubscription: Subscription | null = null;
  private statsBroadcastPending = false;
  private statsBroadcastTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private solPriceRuntime!: SolPriceRuntime;
  private tradeWatcherRuntime!: TradeWatcherRuntime;
  private snapshotRuntime!: SnapshotRuntime;

  constructor(
    private readonly pumpPortalService: PumpPortalService,
    private readonly tokenMetadataService: TokenMetadataService,
    private readonly monitorFilterService: MonitorFilterService,
    private readonly valkey: ValkeyService,
    private readonly monitorStatsService: MonitorStatsService,
    private readonly mcapCacheService: McapCacheService,
    private readonly tokenService: TokenService,
    private readonly monitorPersistenceService: MonitorPersistenceService,
    private readonly monitorHttpClientService: MonitorHttpClientService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!CONFIG.monitor.enabled) {
      this.logger.log('Monitor disabled');
      return;
    }

    if (!CONFIG.monitor.internalSecret) {
      throw new Error('MONITOR_INTERNAL_SECRET is required — the monitor cannot trigger pipelines without it');
    }

    this.solPriceRuntime = new SolPriceRuntime();
    this.tradeWatcherRuntime = new TradeWatcherRuntime(
      this.pumpPortalService,
      this.solPriceRuntime,
      this.monitorStatsService,
      this.valkey,
      this.mcapCacheService,
      this.monitorPersistenceService,
      this.monitorHttpClientService,
    );
    this.snapshotRuntime = new SnapshotRuntime(this.monitorStatsService, this.monitorPersistenceService);

    await this.mcapCacheService.clearMcapCache();
    await this.tradeWatcherRuntime.rebuildFromDb();
    await this.solPriceRuntime.start();
    this.tradeWatcherRuntime.start();
    this.snapshotRuntime.start();

    this.queue.onDrain = () => this.metrics.setMonitorQueueDepth(this.queue.size);
    this.tokenSubscription = this.pumpPortalService.token$.subscribe((event) => this.handleEvent(event));
    this.pumpPortalService.connect();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    this.tokenSubscription?.unsubscribe();
    this.queue.clear();
    if (this.statsBroadcastTimer) {
      clearTimeout(this.statsBroadcastTimer);
      this.statsBroadcastTimer = null;
    }
    this.pumpPortalService.disconnect();
    this.solPriceRuntime?.stop();
    this.tradeWatcherRuntime?.stop();
    this.snapshotRuntime?.stop();
  }

  /**
   * Accepts a raw PumpPortal token event, updates lightweight counters
   * immediately, and enqueues the heavier async processing work.
   *
   * Events are processed through a bounded queue so bursts do not create
   * unbounded concurrency. When the queue is full, the event is dropped and
   * recorded in Prometheus instead of blocking the monitor.
   */
  private handleEvent(event: PumpPortalEvent): void {
    void this.monitorStatsService.incrementStat('totalLaunched');
    this.scheduleStatsBroadcast();

    const accepted = this.queue.add(() => this.processEvent(event));
    if (accepted) {
      this.metrics.setMonitorQueueDepth(this.queue.size);
    } else {
      this.metrics.incMonitorEventDropped();
    }
  }

  /**
   * Processes a single PumpPortal token event end to end.
   *
   * The event flow is:
   * - skip events without an IPFS metadata URI
   * - fetch and validate token metadata
   * - apply the monitor filter to build a candidate feed token
   * - enrich with market cap data when available
   * - deduplicate by normalized website domain via Valkey
   * - persist the token, broadcast it to API replicas, and start trade watching
   *
   * Any error is logged and swallowed so one bad event does not stall the queue.
   */
  private async processEvent(event: PumpPortalEvent): Promise<void> {
    try {
      if (!event.uri) return;

      const metadata = await this.tokenMetadataService.fetchFromIpfs(event.uri);
      if (!metadata) return;

      const token = this.monitorFilterService.tryBuild(event, metadata);
      if (!token) return;

      if (event.marketCapSol !== null) {
        token.marketCapSol = event.marketCapSol;

        const solUsd = this.solPriceRuntime.getPrice();
        if (solUsd !== null) token.marketCapUsd = event.marketCapSol * solUsd;
      }

      const dedupKey = buildDedupKey(token.websiteUrl);
      const isNew = await this.valkey.setNx(dedupKey, true, CONFIG.monitor.dedupTtlSeconds);
      if (!isNew) return;

      await this.monitorStatsService.incrementStat('utilityDetected');
      this.scheduleStatsBroadcast();

      await this.persistToken(token);
      // Seed the mcap cache with the value PumpPortal sent on creation. The cache is the only source
      // REST `GET /monitor/tokens` reads from, so without this a fresh page load on a Monitoring token shows "—" until
      // the first trade event refreshes the cache. The trade-watcher overwrites this on the next trade tick.
      // Residual race: a REST request landing between `persistToken` and this write still sees "—", but the window
      // shrinks from "until first trade" (minutes-to-hours) to one await.
      if (event.marketCapSol !== null) {
        await this.mcapCacheService.setMcap(token.address, event.marketCapSol, token.marketCapUsd ?? null);
      }
      await this.valkey.publish(MONITOR_BROADCAST_CHANNEL, { type: 'token', data: { ...token, status: 'monitoring' } });
      this.tradeWatcherRuntime.watch(token);

      this.logger.log(
        `[Monitor] Match: ${token.symbol} — ${token.websiteUrl} — @${token.twitterHandle ?? 'community'}`,
      );
    } catch (error) {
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

    await this.monitorPersistenceService.createMonitoredToken(token.address);
  }

  /** Broadcasts stats at most once per second. */
  private scheduleStatsBroadcast(): void {
    if (this.statsBroadcastPending) return;
    this.statsBroadcastPending = true;

    this.statsBroadcastTimer = setTimeout(async () => {
      this.statsBroadcastTimer = null;
      this.statsBroadcastPending = false;
      if (this.stopped) return;

      try {
        const [allTime, today] = await Promise.all([
          this.monitorStatsService.getStats(),
          this.monitorStatsService.getTodayStats(),
        ]);
        await this.valkey.publish(MONITOR_BROADCAST_CHANNEL, { type: 'stats', data: { allTime, today } });
      } catch {
        // Best-effort — Valkey may be disconnecting during shutdown
      }
    }, 1000);
    this.statsBroadcastTimer.unref();
  }
}

// ── Helpers ──────────────────────────────────────────────────────────

/**
 * Builds the Valkey dedup key used to suppress repeat detections for the same site.
 *
 * URLs are normalized to a hostname-based key (stripping protocol and `www.`)
 * so variants like `https://www.example.com` and `http://example.com/path`
 * collapse to the same dedup bucket. If URL parsing fails, we fall back to the
 * lowercased raw string to keep dedup best-effort instead of throwing.
 */
const buildDedupKey = (url: string): string => {
  try {
    const parsed = new URL(ensureProtocol(url));
    const domain = parsed.hostname.replace(/^www\./, '').toLowerCase();
    return `monitor:seen:${domain}`;
  } catch {
    return `monitor:seen:${url.toLowerCase()}`;
  }
};
