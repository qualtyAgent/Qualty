import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';

/**
 * Shared Valkey (Redis-compatible) client for non-BullMQ operations.
 *
 * BullMQ manages its own internal connections — this service is for
 * app-level usage like pipeline tracking keys (`pipeline:running:{address}`)
 * and any future caching needs.
 *
 * Crashes the app on startup if Valkey is unreachable (same pattern as
 * {@link DynamoDBService}). Implements `OnModuleDestroy` to cleanly close
 * the connection when NestJS shuts down.
 */
@Injectable()
export class ValkeyService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ValkeyService.name);
  private readonly client: Redis;

  /** Set to true during shutdown so the retry strategy stops reconnecting. */
  private shuttingDown = false;

  constructor() {
    const host = process.env.VALKEY_HOST ?? 'localhost';
    const port = Number.parseInt(process.env.VALKEY_PORT ?? '6379', 10);
    const password = process.env.VALKEY_PASSWORD || undefined;

    this.logger.log(`Connecting to Valkey at ${host}:${port}`);

    // lazyConnect: true — don't connect in the constructor. We'll connect
    // explicitly in onModuleInit so we can crash the app if Valkey is down.
    this.client = new Redis({
      host,
      port,
      password,
      lazyConnect: true,
      // Exponential backoff on connection failures (50ms, 100ms, ... up to 2s).
      // Returns null during shutdown to stop retrying and let the process exit.
      retryStrategy: (times) => (this.shuttingDown ? null : Math.min(times * 50, 2000)),
      maxRetriesPerRequest: 3,
    });

    this.client.on('error', (err) => {
      // Suppress connection errors during shutdown — these are expected
      // as the retry loop winds down.
      if (!this.shuttingDown) {
        this.logger.error('Valkey connection error:', err);
      }
    });
  }

  /**
   * Connects to Valkey and verifies connectivity with a PING.
   * Throws on failure — the app won't start if Valkey is unreachable.
   */
  async onModuleInit(): Promise<void> {
    try {
      await this.client.connect();
      await this.client.ping();
      this.logger.log(
        `Connected to Valkey at ${this.client.options.host}:${this.client.options.port}`,
      );
    } catch (error) {
      this.logger.error('Failed to connect to Valkey — is it running?', error);
      // Disconnect to stop retry loop, then crash
      this.shuttingDown = true;
      this.client.disconnect();
      throw error;
    }
  }

  /**
   * Gets a JSON-parsed value by key.
   * Returns null if the key doesn't exist or on parse error.
   */
  async get<T>(key: string): Promise<T | null> {
    const value = await this.client.get(key);
    if (!value) return null;

    try {
      return JSON.parse(value) as T;
    } catch {
      this.logger.warn(`Failed to parse value for key "${key}"`);
      return null;
    }
  }

  /**
   * Sets a JSON-serialized value with an optional TTL in seconds.
   * If no TTL is provided, the key never expires.
   */
  async set(key: string, value: unknown, ttlSeconds?: number): Promise<void> {
    const serialized = JSON.stringify(value);
    if (ttlSeconds) {
      await this.client.setex(key, ttlSeconds, serialized);
    } else {
      await this.client.set(key, serialized);
    }
  }

  /** Deletes a key. */
  async del(key: string): Promise<void> {
    await this.client.del(key);
  }

  /** Checks if a key exists. */
  async exists(key: string): Promise<boolean> {
    const result = await this.client.exists(key);
    return result === 1;
  }

  /** Exposes the raw ioredis client for advanced operations. */
  getClient(): Redis {
    return this.client;
  }

  async onModuleDestroy(): Promise<void> {
    this.logger.log('Closing Valkey connection');

    // Stop ioredis from retrying — without this, the retry timer keeps
    // the event loop alive and the process hangs after Ctrl+C.
    this.shuttingDown = true;

    // disconnect() is forceful (closes the socket immediately), unlike
    // quit() which sends a QUIT command and needs an active connection.
    this.client.disconnect();
  }
}
