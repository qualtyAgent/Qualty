import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';

import { MonitorPersistenceService } from '../monitor-persistence';
import { MonitorStateService } from './monitor-state.service';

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
 */
@Injectable()
export class MonitorSnapshotService implements OnModuleDestroy {
  private readonly logger = new Logger(MonitorSnapshotService.name);
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly monitorState: MonitorStateService,
    private readonly monitorPersistenceService: MonitorPersistenceService,
  ) {}

  /** Called by MonitorService when this replica becomes leader. */
  start(): void {
    void this.catchUpAndSchedule();
  }

  /** Stops the midnight scheduler. Called on leadership loss. */
  stop(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.stop();
  }

  private async catchUpAndSchedule(): Promise<void> {
    try {
      await this.catchUp();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Snapshot catch-up failed: ${message}`);
    }

    this.scheduleNextMidnight();
  }

  /** If today-counters belong to a past date, snapshot and reset. */
  private async catchUp(): Promise<void> {
    const today = utcToday();
    const statsDate = await this.monitorState.getStatsDate();

    if (!statsDate) {
      await this.monitorState.setStatsDate(today);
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
      const statsDate = (await this.monitorState.getStatsDate()) ?? utcToday();
      await this.snapshot(statsDate, utcToday());
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Daily snapshot failed: ${message}`);
    }

    this.scheduleNextMidnight();
  }

  /** Reads today's counters, saves to DB, resets for the new day. */
  private async snapshot(forDate: string, newDate: string): Promise<void> {
    const todayStats = await this.monitorState.getTodayStats();

    await this.monitorPersistenceService.upsertDailyStats(forDate, todayStats);
    await this.monitorState.resetTodayStats();
    await this.monitorState.setStatsDate(newDate);

    this.logger.log(
      `Snapshotted ${forDate}: ${todayStats.totalLaunched} launched, ` +
        `${todayStats.utilityDetected} utility, ${todayStats.verifiedCount} verified — today reset`,
    );
  }
}
