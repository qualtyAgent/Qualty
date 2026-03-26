import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type Redis from 'ioredis';

import { CONFIG } from '../config';
import { ValkeyService } from '../infrastructure/valkey/valkey.service';
import { MONITOR_BROADCAST_CHANNEL } from '../types/monitor';

/**
 * Manages Pub/Sub for the monitor feature.
 *
 * All replicas subscribe to the broadcast channel and forward events
 * to their local WebSocket clients via the registered callback.
 */
@Injectable()
export class MonitorPubSubService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MonitorPubSubService.name);

  /** Dedicated subscriber client — ioredis requires a separate connection for subscriptions. */
  private subscriber: Redis | null = null;

  /** Callback invoked for each Pub/Sub broadcast event. */
  private onBroadcastCallback: ((event: Record<string, unknown>) => void) | null = null;

  constructor(private readonly valkey: ValkeyService) {}

  async onModuleInit(): Promise<void> {
    if (!CONFIG.monitor.enabled) return;

    // Dedicated subscriber — ioredis requires a separate connection for subscriptions
    this.subscriber = this.valkey.createClient();
    await this.subscriber.subscribe(MONITOR_BROADCAST_CHANNEL);

    this.subscriber.on('message', (_channel: string, message: string) => {
      try {
        const event = JSON.parse(message) as Record<string, unknown>;
        this.onBroadcastCallback?.(event);
      } catch {
        // Malformed JSON — skip
      }
    });

    this.logger.log(`Subscribed to ${MONITOR_BROADCAST_CHANNEL}`);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.subscriber) {
      await this.subscriber.unsubscribe(MONITOR_BROADCAST_CHANNEL).catch(() => {});
      this.subscriber.disconnect();
      this.subscriber = null;
    }
  }

  /** Registers a callback for incoming broadcast events. */
  onBroadcast(callback: (event: Record<string, unknown>) => void): void {
    this.onBroadcastCallback = callback;
  }

  /** Publishes a broadcast event to all replicas. */
  async publish(event: Record<string, unknown>): Promise<void> {
    await this.valkey.publish(MONITOR_BROADCAST_CHANNEL, event);
  }
}
