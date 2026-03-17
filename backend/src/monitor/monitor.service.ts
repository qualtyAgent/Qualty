import { forwardRef, Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';

import { CONFIG } from '../config';
import { ValkeyService } from '../infrastructure/valkey/valkey.service';
import { MonitorFeedToken, PumpPortalEvent } from '../types/monitor';
import { IpfsMetadataService } from './ipfs-metadata.service';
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
 */
@Injectable()
export class MonitorService implements OnModuleInit {
  private readonly logger = new Logger(MonitorService.name);

  /** In-memory ring buffer of recent filtered tokens (most recent first). */
  private readonly ringBuffer: MonitorFeedToken[] = [];

  private inFlightCount = 0;
  private readonly maxInFlight = 20;
  private readonly queue: PumpPortalEvent[] = [];
  private readonly maxQueueSize = 200;

  constructor(
    private readonly pumpPortal: PumpPortalService,
    private readonly ipfsMetadata: IpfsMetadataService,
    private readonly filter: MonitorFilterService,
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

    this.pumpPortal.onToken((event) => this.handleEvent(event));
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

  private handleEvent(event: PumpPortalEvent): void {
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

      // Enrich with initial market cap from the PumpPortal creation event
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
