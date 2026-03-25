import { randomUUID } from 'node:crypto';

import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type Redis from 'ioredis';

import { CONFIG } from '../config';
import { ValkeyService } from '../infrastructure/valkey/valkey.service';
import { MONITOR_BROADCAST_CHANNEL, MonitorStats } from '../types/monitor';

/** Valkey hash for all-time cumulative stats (never reset). */
const KEY_STATS = 'monitor:stats';
/** Valkey hash for today's stats (reset at midnight UTC by the snapshot job). */
const KEY_STATS_TODAY = 'monitor:stats:today';
/** Valkey key for the UTC date the today-counters belong to. */
const KEY_STATS_DATE = 'monitor:stats:date';
/** Valkey hash storing latest mcap per token address. */
const KEY_MCAP = 'monitor:mcap';
/** Valkey key for leader election lock. */
const KEY_LEADER = 'monitor:leader';

/** Leader lock TTL — if the leader dies, another replica takes over after this period. */
const LEADER_LOCK_TTL_SECONDS = 30;
/** Leader heartbeat interval — must be less than LEADER_LOCK_TTL_SECONDS. */
const LEADER_HEARTBEAT_MS = 10_000;

/**
 * Manages leader election and Pub/Sub for the monitor feature.
 *
 * Only one replica (the leader) connects to PumpPortal and processes the feed.
 * All replicas subscribe to the Pub/Sub channel and forward broadcasts
 * to their local WebSocket clients.
 */
@Injectable()
export class MonitorStateService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MonitorStateService.name);

  /** Unique ID for this replica — used as the leader lock value. */
  private readonly replicaId = randomUUID();

  /** Dedicated subscriber client — ioredis requires a separate connection for subscriptions. */
  private subscriber: Redis | null = null;

  /** Handle for the leader heartbeat interval. */
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  /** Handle for the follower poll — periodically tries to acquire the leader lock. */
  private followerPollTimer: ReturnType<typeof setInterval> | null = null;

  /** Whether this replica currently holds the leader lock. */
  private _isLeader = false;

  /** Callback invoked when this replica becomes the leader. */
  private onBecomeLeaderCallback: (() => void) | null = null;

  /** Callback invoked when this replica loses the leader lock. */
  private onLoseLeadershipCallback: (() => void) | null = null;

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

    this.logger.log(`Replica ${this.replicaId.slice(0, 8)} subscribed to ${MONITOR_BROADCAST_CHANNEL}`);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    if (this.followerPollTimer) {
      clearInterval(this.followerPollTimer);
      this.followerPollTimer = null;
    }

    if (this.subscriber) {
      await this.subscriber.unsubscribe(MONITOR_BROADCAST_CHANNEL).catch(() => {});
      this.subscriber.disconnect();
      this.subscriber = null;
    }

    if (this._isLeader) {
      await this.releaseLeader();
    }
  }

  // ── Leader election ─────────────────────────────────────────────────

  get isLeader(): boolean {
    return this._isLeader;
  }

  /** Registers a callback invoked when this replica becomes the leader. */
  onBecomeLeader(callback: () => void): void {
    this.onBecomeLeaderCallback = callback;
  }

  /** Registers a callback invoked when this replica loses the leader lock. */
  onLoseLeadership(callback: () => void): void {
    this.onLoseLeadershipCallback = callback;
  }

  /**
   * Attempts to acquire the leader lock. On success, stops follower polling
   * and starts the heartbeat. On failure, starts polling to retry periodically.
   */
  async tryAcquireLeader(): Promise<boolean> {
    const result = await this.valkey.client.set(KEY_LEADER, this.replicaId, 'EX', LEADER_LOCK_TTL_SECONDS, 'NX');

    if (result === 'OK') {
      this._isLeader = true;
      this.stopFollowerPoll();
      this.startHeartbeat();
      this.logger.log(`Replica ${this.replicaId.slice(0, 8)} acquired leader lock`);
      this.onBecomeLeaderCallback?.();
      return true;
    }

    this.startFollowerPoll();
    return false;
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer) return;

    this.heartbeatTimer = setInterval(() => {
      void this.renewLeader();
    }, LEADER_HEARTBEAT_MS);
    this.heartbeatTimer.unref();
  }

  /** Periodically tries to acquire the leader lock so a follower can take over if the leader dies. */
  private startFollowerPoll(): void {
    if (this.followerPollTimer) return;

    this.followerPollTimer = setInterval(() => {
      void this.tryAcquireLeader();
    }, LEADER_LOCK_TTL_SECONDS * 1000);
    this.followerPollTimer.unref();
  }

  private stopFollowerPoll(): void {
    if (!this.followerPollTimer) return;
    clearInterval(this.followerPollTimer);
    this.followerPollTimer = null;
  }

  /** Renews the leader lock atomically — only extends TTL if we still own it. */
  private async renewLeader(): Promise<void> {
    const script = `
      if redis.call("GET", KEYS[1]) == ARGV[1] then
        return redis.call("EXPIRE", KEYS[1], ARGV[2])
      else
        return 0
      end
    `;

    const result = await this.valkey.client.eval(script, 1, KEY_LEADER, this.replicaId, LEADER_LOCK_TTL_SECONDS);

    if (result === 0) {
      this._isLeader = false;
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      this.logger.warn(`Replica ${this.replicaId.slice(0, 8)} lost leader lock`);
      this.onLoseLeadershipCallback?.();
      this.startFollowerPoll();
    }
  }

  private async releaseLeader(): Promise<void> {
    const script = `
      if redis.call("GET", KEYS[1]) == ARGV[1] then
        return redis.call("DEL", KEYS[1])
      else
        return 0
      end
    `;
    await this.valkey.client.eval(script, 1, KEY_LEADER, this.replicaId);
    this._isLeader = false;
  }

  // ── Stats ───────────────────────────────────────────────────────────

  /** Parses a Valkey stats hash into a MonitorStats object. */
  private parseStats(data: Record<string, string>): MonitorStats {
    return {
      totalLaunched: Number(data.totalLaunched) || 0,
      utilityDetected: Number(data.utilityDetected) || 0,
      verifiedCount: Number(data.verifiedCount) || 0,
      droppedCount: Number(data.droppedCount) || 0,
    };
  }

  /** Reads all-time cumulative stats. */
  async getStats(): Promise<MonitorStats> {
    return this.parseStats(await this.valkey.client.hgetall(KEY_STATS));
  }

  /** Reads today's stats. */
  async getTodayStats(): Promise<MonitorStats> {
    return this.parseStats(await this.valkey.client.hgetall(KEY_STATS_TODAY));
  }

  /** Increments a stat counter in both all-time and today hashes. */
  async incrementStat(field: keyof MonitorStats, by = 1): Promise<void> {
    await Promise.all([
      this.valkey.client.hincrby(KEY_STATS, field, by),
      this.valkey.client.hincrby(KEY_STATS_TODAY, field, by),
    ]);
  }

  /** Reads the UTC date the today-counters belong to. */
  async getStatsDate(): Promise<string | null> {
    return this.valkey.get<string>(KEY_STATS_DATE);
  }

  /** Sets the UTC date the today-counters belong to. */
  async setStatsDate(date: string): Promise<void> {
    await this.valkey.set(KEY_STATS_DATE, date);
  }

  /** Resets today's stats hash to zero. */
  async resetTodayStats(): Promise<void> {
    await this.valkey.client.del(KEY_STATS_TODAY);
  }

  // ── Mcap cache ──────────────────────────────────────────────────────

  /** Caches the latest mcap for a token. */
  async setMcap(address: string, marketCapSol: number, marketCapUsd: number | null): Promise<void> {
    await this.valkey.client.hset(KEY_MCAP, address, JSON.stringify({ marketCapSol, marketCapUsd }));
  }

  /** Reads cached mcap for a token. */
  async getMcap(address: string): Promise<{ marketCapSol: number; marketCapUsd: number | null } | null> {
    const raw = await this.valkey.client.hget(KEY_MCAP, address);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as { marketCapSol: number; marketCapUsd: number | null };
    } catch {
      return null;
    }
  }

  /** Reads cached mcap for multiple tokens at once. */
  async getMcapBulk(addresses: string[]): Promise<Map<string, { marketCapSol: number; marketCapUsd: number | null }>> {
    if (addresses.length === 0) return new Map();

    const values = await this.valkey.client.hmget(KEY_MCAP, ...addresses);
    const result = new Map<string, { marketCapSol: number; marketCapUsd: number | null }>();

    for (let i = 0; i < addresses.length; i++) {
      const raw = values[i];
      if (!raw) continue;
      try {
        result.set(addresses[i], JSON.parse(raw));
      } catch {
        // skip malformed
      }
    }

    return result;
  }

  /** Removes cached mcap for a token (on eviction). */
  async removeMcap(address: string): Promise<void> {
    await this.valkey.client.hdel(KEY_MCAP, address);
  }

  /** Clears the entire mcap cache. Called on leader startup to remove orphaned entries from previous leader. */
  async clearMcapCache(): Promise<void> {
    await this.valkey.client.del(KEY_MCAP);
  }

  /** Merges cached mcap data from Valkey into a list of monitor token DTOs. */
  async enrichWithMcap(items: { address: string; marketCapSol?: number; marketCapUsd?: number }[]): Promise<void> {
    const addresses = items.map((i) => i.address);
    const mcapMap = await this.getMcapBulk(addresses);

    for (const item of items) {
      const mcap = mcapMap.get(item.address);
      if (mcap) {
        item.marketCapSol = mcap.marketCapSol;
        if (mcap.marketCapUsd != null) item.marketCapUsd = mcap.marketCapUsd;
      }
    }
  }

  // ── Pub/Sub ─────────────────────────────────────────────────────────

  /** Registers a callback for incoming broadcast events. */
  onBroadcast(callback: (event: Record<string, unknown>) => void): void {
    this.onBroadcastCallback = callback;
  }

  /** Publishes a broadcast event to all replicas. */
  async publish(event: Record<string, unknown>): Promise<void> {
    await this.valkey.publish(MONITOR_BROADCAST_CHANNEL, event);
  }
}
