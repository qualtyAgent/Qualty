import { randomUUID } from 'node:crypto';

import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';

import { ValkeyService } from '../infrastructure/valkey/valkey.service';

/** Valkey key for leader election lock. */
const KEY_LEADER = 'monitor:leader';

/** Leader lock TTL — if the leader dies, another replica takes over after this period. */
const LEADER_LOCK_TTL_SECONDS = 30;
/** Leader heartbeat interval — must be less than LEADER_LOCK_TTL_SECONDS. */
const LEADER_HEARTBEAT_MS = 10_000;

/**
 * Manages leader election for the monitor feature via Valkey.
 *
 * Only one replica (the leader) connects to PumpPortal and processes the feed.
 * Uses `SET NX EX` for lock acquisition and a Lua heartbeat script for renewal.
 * Followers poll periodically to take over if the leader dies.
 */
@Injectable()
export class LeaderElectionService implements OnModuleDestroy {
  private readonly logger = new Logger(LeaderElectionService.name);

  /** Unique ID for this replica — used as the leader lock value. */
  private readonly replicaId = randomUUID();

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

  constructor(private readonly valkey: ValkeyService) {}

  async onModuleDestroy(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    if (this.followerPollTimer) {
      clearInterval(this.followerPollTimer);
      this.followerPollTimer = null;
    }

    if (this._isLeader) {
      await this.releaseLeader();
    }
  }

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
}
