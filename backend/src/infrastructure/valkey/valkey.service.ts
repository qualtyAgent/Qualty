import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';

import { CONFIG } from '../../config';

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

  constructor() {
    const { host, port, password } = CONFIG.valkey;

    this.logger.log(`Connecting to Valkey at ${host}:${port}`);

    this.client = new Redis({
      host,
      port,
      password,
      // Don't connect in the constructor — we connect explicitly in
      // onModuleInit so we can crash the app if Valkey is down.
      lazyConnect: true,
      // No reconnection retries. Valkey is either up or it isn't — the
      // whole queue depends on it, so retrying just delays the inevitable.
      // This also means no retry timers keeping the event loop alive after
      // shutdown (no shuttingDown flag or error suppression needed).
      // BullMQ manages its own ioredis connections with its own retry logic.
      retryStrategy: () => null,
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
      this.logger.log(`Connected to Valkey at ${this.client.options.host}:${this.client.options.port}`);
    } catch (error) {
      this.logger.error('Failed to connect to Valkey — is it running?', error);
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

  /**
   * Sets a key only if it doesn't already exist (atomic SET NX).
   * Returns `true` if the key was set, `false` if it already existed.
   */
  async setNx(key: string, value: unknown, ttlSeconds: number): Promise<boolean> {
    const serialized = JSON.stringify(value);
    const result = await this.client.set(key, serialized, 'EX', ttlSeconds, 'NX');
    return result === 'OK';
  }

  /** Exposes the raw ioredis client for advanced operations. */
  getClient(): Redis {
    return this.client;
  }

  async onModuleDestroy(): Promise<void> {
    this.logger.log('Closing Valkey connection');
    // disconnect() closes the socket immediately. quit() would send a QUIT
    // command first, but that needs an active connection to work.
    this.client.disconnect();
  }
}
