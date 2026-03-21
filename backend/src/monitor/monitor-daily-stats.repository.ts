import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { MonitorStats } from '../types/monitor';
import { MonitorDailyStatsEntity } from './monitor-daily-stats.entity';

@Injectable()
export class MonitorDailyStatsRepository {
  constructor(
    @InjectRepository(MonitorDailyStatsEntity)
    private readonly repository: Repository<MonitorDailyStatsEntity>,
  ) {}

  /** Upserts a daily stats row — last snapshot wins. */
  async upsert(date: string, stats: MonitorStats): Promise<void> {
    await this.repository.upsert(
      {
        date,
        totalLaunched: stats.totalLaunched,
        utilityDetected: stats.utilityDetected,
        verifiedCount: stats.verifiedCount,
        droppedCount: stats.droppedCount,
      },
      ['date'],
    );
  }
}
