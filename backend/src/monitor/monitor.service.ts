import { forwardRef, Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';

import { CONFIG } from '../config';
import { MetricsRecorder } from '../infrastructure/metrics/metrics';
import { ValkeyService } from '../infrastructure/valkey/valkey.service';
import { TokenMetadataService } from '../token/token-metadata.service';
import { MonitorFeedToken, PumpPortalEvent } from '../types/monitor';
import { ensureProtocol } from '../utils/url';
import { MonitorGateway } from './monitor.gateway';
import { MonitorFilterService } from './monitor-filter.service';
import { PumpPortalService } from './pump-portal.service';
import { SolPriceService } from './sol-price.service';
import { TradeWatcherService } from './trade-watcher.service';

/**
 * Orchestrates the monitor pipeline: PumpPortal events → IPFS metadata fetch →
 * filter → dedup → broadcast to connected WebSocket clients → trade watching.
 *
 * Uses an in-memory ring buffer to store recent tokens. Newly connected clients
 * receive a snapshot of the buffer so they see recent activity immediately.
 *
 * **Event queue:** When more events arrive than can be processed concurrently,
 * they're queued (configurable via `MONITOR_MAX_QUEUE_SIZE`) instead of dropped.
 * Dropped events are tracked via the `monitor_events_dropped_total` Prometheus counter.
 */
@Injectable()
export class MonitorService implements OnModuleInit {
  private readonly logger = new Logger(MonitorService.name);
  private readonly metrics = MetricsRecorder.getInstance();

  /** In-memory ring buffer of recent filtered tokens (most recent first). */
  private readonly ringBuffer: MonitorFeedToken[] = [];

  /** Number of IPFS metadata fetches currently in progress. */
  private inFlightCount = 0;

  /** Pending events waiting for a free slot. */
  private readonly queue: PumpPortalEvent[] = [];

  constructor(
    private readonly pumpPortal: PumpPortalService,
    private readonly tokenMetadata: TokenMetadataService,
    private readonly filterService: MonitorFilterService,
    @Inject(forwardRef(() => MonitorGateway))
    private readonly gateway: MonitorGateway,
    private readonly valkey: ValkeyService,
    private readonly solPrice: SolPriceService,
    private readonly tradeWatcher: TradeWatcherService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!CONFIG.monitor.enabled) {
      this.logger.log('Monitor disabled (MONITOR_ENABLED=false)');
      return;
    }

    this.pumpPortal.token$.subscribe((event) => this.handleEvent(event));
    this.tradeWatcher.start();
    this.pumpPortal.connect();
  }

  /** Returns a snapshot of the ring buffer (most recent first). */
  getRecentTokens(): MonitorFeedToken[] {
    return [...this.ringBuffer];
  }

  /**
   * Updates a token's mcap in the ring buffer.
   * Called by the gateway when it receives a token_update broadcast.
   */
  updateTokenMcap(address: string, marketCapSol: number, marketCapUsd: number | null): void {
    const token = this.ringBuffer.find((t) => t.address === address);
    if (!token) return;

    token.marketCapSol = marketCapSol;
    if (marketCapUsd != null) token.marketCapUsd = marketCapUsd;
  }

  /** Marks a token as verified in the ring buffer. */
  markTokenVerified(address: string): void {
    const token = this.ringBuffer.find((t) => t.address === address);
    if (token) token.verified = true;
  }

  /** Removes a token from the ring buffer. */
  removeToken(address: string): void {
    const idx = this.ringBuffer.findIndex((t) => t.address === address);
    if (idx !== -1) this.ringBuffer.splice(idx, 1);
  }

  /** Handles a raw PumpPortal event — queues if at capacity, drops if queue is full. */
  private handleEvent(event: PumpPortalEvent): void {
    if (this.inFlightCount < CONFIG.monitor.maxInFlight) {
      void this.processEvent(event);
    } else if (this.queue.length < CONFIG.monitor.maxQueueSize) {
      this.queue.push(event);
      this.metrics.setMonitorQueueDepth(this.queue.length);
    } else {
      this.metrics.incMonitorEventDropped();
    }
  }

  /** Pulls the next event from the queue and processes it. */
  private drainQueue(): void {
    if (this.queue.length === 0) return;
    /* v8 ignore next -- defensive: unreachable since inFlightCount is decremented before drainQueue */
    if (this.inFlightCount >= CONFIG.monitor.maxInFlight) return;

    const next = this.queue.shift()!;
    this.metrics.setMonitorQueueDepth(this.queue.length);
    void this.processEvent(next);
  }

  /** The async pipeline for a single token event. */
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

      // Add to ring buffer
      this.ringBuffer.unshift(token);
      if (this.ringBuffer.length > CONFIG.monitor.ringBufferSize) {
        this.ringBuffer.pop();
      }

      // Broadcast to all connected WebSocket clients
      this.gateway.broadcastToken(token);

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

  /**
   * Builds a Valkey key for deduplication based on the website domain.
   * Strips protocol and www. to normalize URLs.
   */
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
