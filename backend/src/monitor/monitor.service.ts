import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

import { CONFIG } from '../config';
import { ValkeyService } from '../infrastructure/valkey/valkey.service';
import { TokenService } from '../token/token.service';
import { MonitorFeedToken, PumpPortalEvent } from '../types/monitor';
import { IpfsMetadataService } from './ipfs-metadata.service';
import { MonitorFilterService } from './monitor-filter.service';
import { MonitorSnapshotService } from './monitor-snapshot.service';
import { MonitorStateService } from './monitor-state.service';
import { MonitorTokenStatusRepository } from './monitor-token-status.repository';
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
 */
@Injectable()
export class MonitorService implements OnModuleInit {
  private readonly logger = new Logger(MonitorService.name);

  private inFlightCount = 0;
  private readonly maxInFlight = 20;
  private readonly queue: PumpPortalEvent[] = [];
  private readonly maxQueueSize = 200;

  /** Throttle stats broadcasts to 1/sec max. */
  private statsBroadcastPending = false;

  constructor(
    private readonly pumpPortal: PumpPortalService,
    private readonly ipfsMetadata: IpfsMetadataService,
    private readonly filter: MonitorFilterService,
    private readonly valkey: ValkeyService,
    private readonly solPrice: SolPriceService,
    private readonly tradeWatcher: TradeWatcherService,
    private readonly monitorState: MonitorStateService,
    private readonly tokenService: TokenService,
    private readonly statusRepo: MonitorTokenStatusRepository,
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

    this.pumpPortal.onToken((event) => this.handleEvent(event));

    // Rebuild trade watchlist from DB (leader failover recovery)
    await this.tradeWatcher.rebuildFromDb();

    this.tradeWatcher.start();
    this.snapshot.start();
    this.pumpPortal.connect();
  }

  private handleEvent(event: PumpPortalEvent): void {
    void this.monitorState.incrementStat('totalLaunched');
    this.scheduleStatsBroadcast();

    if (this.inFlightCount < this.maxInFlight) {
      void this.processEvent(event);
    } else if (this.queue.length < this.maxQueueSize) {
      this.queue.push(event);
    }
  }

  private drainQueue(): void {
    if (this.queue.length === 0) return;
    if (this.inFlightCount >= this.maxInFlight) return;

    const next = this.queue.shift()!;
    void this.processEvent(next);
  }

  private async processEvent(event: PumpPortalEvent): Promise<void> {
    this.inFlightCount++;

    try {
      if (!event.uri) return;

      const metadata = await this.ipfsMetadata.fetchMetadata(event.uri);
      if (!metadata) return;

      const token = this.filter.apply(event, metadata);
      if (!token) return;

      // Enrich with initial market cap
      if (event.marketCapSol != null) {
        token.marketCapSol = event.marketCapSol;
        const solUsd = this.solPrice.getPrice();
        if (solUsd !== null) {
          token.marketCapUsd = event.marketCapSol * solUsd;
        }
      }

      // Deduplicate by website domain
      const dedupKey = this.buildDedupKey(token.websiteUrl);
      const alreadySeen = await this.valkey.exists(dedupKey);
      if (alreadySeen) return;
      await this.valkey.set(dedupKey, true, CONFIG.monitor.dedupTtlSeconds);

      // Count as utility detection
      await this.monitorState.incrementStat('utilityDetected');
      this.scheduleStatsBroadcast();

      // Persist to DB — save token metadata + monitor status
      await this.persistToken(token);

      // Broadcast to all replicas via Pub/Sub
      await this.monitorState.publish({ type: 'token', data: { ...token, status: 'monitoring' } });

      // Start watching trade activity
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
    await this.tokenService.saveMonitorToken({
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
      const parsed = new URL(url.startsWith('http') ? url : `https://${url}`);
      const domain = parsed.hostname.replace(/^www\./, '').toLowerCase();
      return `monitor:seen:${domain}`;
    } catch {
      return `monitor:seen:${url.toLowerCase()}`;
    }
  }
}
