import { Injectable } from '@nestjs/common';

import { InjectDrizzle } from '../infrastructure/persistence/drizzle.inject';
import { DrizzleDB } from '../infrastructure/persistence/drizzle.provider';
import { MonitorStats } from '../types/monitor';
import { monitorDailyStats } from './monitor-daily-stats.schema';

@Injectable()
export class MonitorDailyStatsRepository {
  constructor(@InjectDrizzle() private readonly db: DrizzleDB) {}

  /** Upserts a daily stats row — last snapshot wins. */
  async upsert(date: string, stats: MonitorStats): Promise<void> {
    const values = {
      date,
      totalLaunched: stats.totalLaunched,
      utilityDetected: stats.utilityDetected,
      verifiedCount: stats.verifiedCount,
      droppedCount: stats.droppedCount,
    };

    await this.db.insert(monitorDailyStats).values(values).onConflictDoUpdate({
      target: monitorDailyStats.date,
      set: values,
    });
  }
}
