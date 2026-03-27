import { Injectable } from '@nestjs/common';

import { ValkeyService } from '../infrastructure/valkey/valkey.service';
import { MonitorStats } from '../types/monitor';

/** Valkey hash for all-time cumulative stats (never reset). */
const KEY_STATS = 'monitor:stats';
/** Valkey hash for today's stats (reset at midnight UTC by the snapshot job). */
const KEY_STATS_TODAY = 'monitor:stats:today';
/** Valkey key for the UTC date the today-counters belong to. */
const KEY_STATS_DATE = 'monitor:stats:date';

/** Manages monitor stats counters in Valkey (all-time + today). */
@Injectable()
export class MonitorStatsService {
  constructor(private readonly valkey: ValkeyService) {}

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
}
