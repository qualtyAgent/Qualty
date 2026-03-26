import { Logger } from '@nestjs/common';

import { MonitorPersistenceService } from '../../monitor-persistence';
import { MonitorStatsService } from '../monitor-stats.service';

/** Returns today's UTC date as YYYY-MM-DD. */
const utcToday = (): string => new Date().toISOString().slice(0, 10);

/** Returns milliseconds until the next midnight UTC. */
const msUntilMidnightUtc = (): number => {
  const now = new Date();
  const midnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return midnight.getTime() - now.getTime();
};

/**
 * Snapshots daily monitor stats to PostgreSQL at midnight UTC.
 *
 * Runs on the leader only. At midnight: reads today's Valkey counters,
 * saves them to `monitor_daily_stats`, resets today's hash.
 * On startup, catches up if a midnight was missed.
 *
 * Created per leader election and discarded on leadership loss.
 */
export class SnapshotRuntime {
  private readonly logger = new Logger(SnapshotRuntime.name);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(
    private readonly monitorStatsService: MonitorStatsService,
    private readonly monitorPersistenceService: MonitorPersistenceService,
  ) {}

  /** Starts catch-up and midnight scheduling. */
  start(): void {
    void this.catchUpAndSchedule();
  }

  /** Stops the midnight scheduler. Called on leadership loss. */
  stop(): void {
    this.stopped = true;

    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private async catchUpAndSchedule(): Promise<void> {
    try {
      await this.catchUp();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Snapshot catch-up failed: ${message}`);
    }

    if (!this.stopped) this.scheduleNextMidnight();
  }

  /** If today-counters belong to a past date, snapshot and reset. */
  private async catchUp(): Promise<void> {
    const today = utcToday();
    const statsDate = await this.monitorStatsService.getStatsDate();

    if (!statsDate) {
      await this.monitorStatsService.setStatsDate(today);
      this.logger.log(`Initialized stats date to ${today}`);
      return;
    }

    if (statsDate < today) {
      await this.snapshot(statsDate, today);
    }
  }

  private scheduleNextMidnight(): void {
    const ms = msUntilMidnightUtc();
    this.logger.log(`Next daily snapshot in ${Math.round(ms / 60_000)}m (midnight UTC)`);

    this.timer = setTimeout(() => {
      this.timer = null;
      void this.runAndReschedule();
    }, ms);
    this.timer.unref();
  }

  private async runAndReschedule(): Promise<void> {
    try {
      const statsDate = (await this.monitorStatsService.getStatsDate()) ?? utcToday();
      await this.snapshot(statsDate, utcToday());
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Daily snapshot failed: ${message}`);
    }

    if (!this.stopped) this.scheduleNextMidnight();
  }

  /** Reads today's counters, saves to DB, resets for the new day. */
  private async snapshot(forDate: string, newDate: string): Promise<void> {
    const todayStats = await this.monitorStatsService.getTodayStats();

    await this.monitorPersistenceService.upsertDailyStats(forDate, todayStats);
    await this.monitorStatsService.resetTodayStats();
    await this.monitorStatsService.setStatsDate(newDate);

    this.logger.log(
      `Snapshotted ${forDate}: ${todayStats.totalLaunched} launched, ` +
        `${todayStats.utilityDetected} utility, ${todayStats.verifiedCount} verified — today reset`,
    );
  }
}
