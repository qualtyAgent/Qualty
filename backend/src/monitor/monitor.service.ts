import { forwardRef, Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';

import { CONFIG } from '../config';
import { ValkeyService } from '../infrastructure/valkey/valkey.service';
import { MonitorFeedToken, PumpPortalEvent } from '../types/monitor';
import { IpfsMetadataService } from './ipfs-metadata.service';
import { MonitorGateway } from './monitor.gateway';
import { MonitorFilterService } from './monitor-filter.service';
import { PumpPortalService } from './pump-portal.service';

/**
 * Orchestrates the monitor pipeline: PumpPortal events → IPFS metadata fetch →
 * filter → dedup → broadcast to connected WebSocket clients.
 *
 * Uses an in-memory ring buffer to store recent tokens. Newly connected clients
 * receive a snapshot of the buffer so they see recent activity immediately.
 *
 * **Event queue:** When more events arrive than can be processed concurrently,
 * they're queued (up to 200) instead of dropped.
 */
@Injectable()
export class MonitorService implements OnModuleInit {
  private readonly logger = new Logger(MonitorService.name);

  /** In-memory ring buffer of recent filtered tokens (most recent first). */
  private readonly ringBuffer: MonitorFeedToken[] = [];

  /** Number of IPFS metadata fetches currently in progress. */
  private inFlightCount = 0;

  /** Max concurrent IPFS fetches. */
  private readonly maxInFlight = 20;

  /** Pending events waiting for a free slot. */
  private readonly queue: PumpPortalEvent[] = [];

  /** Max queued events — prevents unbounded memory growth during extreme bursts. */
  private readonly maxQueueSize = 200;

  constructor(
    private readonly pumpPortal: PumpPortalService,
    private readonly ipfsMetadata: IpfsMetadataService,
    private readonly filter: MonitorFilterService,
    @Inject(forwardRef(() => MonitorGateway))
    private readonly gateway: MonitorGateway,
    private readonly valkey: ValkeyService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!CONFIG.monitor.enabled) {
      this.logger.log('Monitor disabled (MONITOR_ENABLED=false)');
      return;
    }

    this.pumpPortal.onToken((event) => this.handleEvent(event));
    this.pumpPortal.connect();
  }

  /** Returns a snapshot of the ring buffer (most recent first). */
  getRecentTokens(): MonitorFeedToken[] {
    return [...this.ringBuffer];
  }

  /** Handles a raw PumpPortal event — queues if at capacity. */
  private handleEvent(event: PumpPortalEvent): void {
    if (this.inFlightCount < this.maxInFlight) {
      void this.processEvent(event);
    } else if (this.queue.length < this.maxQueueSize) {
      this.queue.push(event);
    }
  }

  /** Pulls the next event from the queue and processes it. */
  private drainQueue(): void {
    if (this.queue.length === 0) return;
    if (this.inFlightCount >= this.maxInFlight) return;

    const next = this.queue.shift()!;
    void this.processEvent(next);
  }

  /** The async pipeline for a single token event. */
  private async processEvent(event: PumpPortalEvent): Promise<void> {
    this.inFlightCount++;

    try {
      if (!event.uri) return;

      const metadata = await this.ipfsMetadata.fetchMetadata(event.uri);
      if (!metadata) return;

      const token = this.filter.apply(event, metadata);
      if (!token) return;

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
      const parsed = new URL(url.startsWith('http') ? url : `https://${url}`);
      const domain = parsed.hostname.replace(/^www\./, '').toLowerCase();
      return `monitor:seen:${domain}`;
    } catch {
      return `monitor:seen:${url.toLowerCase()}`;
    }
  }
}
