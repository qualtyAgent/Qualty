import { SnapshotRuntime } from '../../../src/monitor/runtimes/snapshot.runtime';

const createMocks = () => {
  const monitorStatsService = {
    getStatsDate: jest.fn().mockResolvedValue(null),
    setStatsDate: jest.fn().mockResolvedValue(undefined),
    getTodayStats: jest.fn().mockResolvedValue({
      totalLaunched: 100,
      utilityDetected: 10,
      verifiedCount: 3,
      droppedCount: 5,
    }),
    resetTodayStats: jest.fn().mockResolvedValue(undefined),
  };

  const persistenceService = {
    upsertDailyStats: jest.fn().mockResolvedValue(undefined),
  };

  const runtime = new SnapshotRuntime(monitorStatsService as any, persistenceService as any);

  return { runtime, monitorStatsService, persistenceService };
};

/** Returns today's UTC date as YYYY-MM-DD (mirrors the runtime's internal helper). */
const utcToday = (): string => new Date().toISOString().slice(0, 10);

describe('SnapshotRuntime', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('catch-up on start', () => {
    it('initializes stats date when none exists', async () => {
      const { runtime, monitorStatsService } = createMocks();
      monitorStatsService.getStatsDate.mockResolvedValue(null);

      runtime.start();
      await jest.advanceTimersByTimeAsync(0);

      expect(monitorStatsService.setStatsDate).toHaveBeenCalledWith(utcToday());
      expect(monitorStatsService.resetTodayStats).not.toHaveBeenCalled();

      runtime.stop();
    });

    it('snapshots and resets when stats date is in the past', async () => {
      const { runtime, monitorStatsService, persistenceService } = createMocks();
      monitorStatsService.getStatsDate.mockResolvedValue('2020-01-01');

      runtime.start();
      await jest.advanceTimersByTimeAsync(0);

      expect(persistenceService.upsertDailyStats).toHaveBeenCalledWith(
        '2020-01-01',
        expect.objectContaining({
          totalLaunched: 100,
          utilityDetected: 10,
        }),
      );
      expect(monitorStatsService.resetTodayStats).toHaveBeenCalled();
      expect(monitorStatsService.setStatsDate).toHaveBeenCalledWith(utcToday());

      runtime.stop();
    });

    it('does not snapshot when stats date is today', async () => {
      const { runtime, monitorStatsService, persistenceService } = createMocks();
      monitorStatsService.getStatsDate.mockResolvedValue(utcToday());

      runtime.start();
      await jest.advanceTimersByTimeAsync(0);

      expect(persistenceService.upsertDailyStats).not.toHaveBeenCalled();
      expect(monitorStatsService.resetTodayStats).not.toHaveBeenCalled();

      runtime.stop();
    });

    it('handles catch-up errors gracefully', async () => {
      const { runtime, monitorStatsService } = createMocks();
      monitorStatsService.getStatsDate.mockRejectedValue(new Error('Valkey down'));

      runtime.start();
      await jest.advanceTimersByTimeAsync(0);

      // Should not crash — continues to schedule midnight
      runtime.stop();
    });

    it('handles non-Error catch-up exceptions', async () => {
      const { runtime, monitorStatsService } = createMocks();
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      monitorStatsService.getStatsDate.mockRejectedValue('raw string');

      runtime.start();
      await jest.advanceTimersByTimeAsync(0);

      runtime.stop();
    });
  });

  describe('midnight scheduling', () => {
    it('schedules next snapshot at midnight UTC', async () => {
      const { runtime, monitorStatsService, persistenceService } = createMocks();
      monitorStatsService.getStatsDate.mockResolvedValue(utcToday());

      runtime.start();
      await jest.advanceTimersByTimeAsync(0);

      // Advance to just past midnight
      const now = new Date();
      const midnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
      const msToMidnight = midnight.getTime() - now.getTime();

      // Reset mocks before midnight fires
      persistenceService.upsertDailyStats.mockClear();
      monitorStatsService.resetTodayStats.mockClear();

      await jest.advanceTimersByTimeAsync(msToMidnight + 100);

      expect(persistenceService.upsertDailyStats).toHaveBeenCalled();
      expect(monitorStatsService.resetTodayStats).toHaveBeenCalled();

      runtime.stop();
    });

    it('handles midnight snapshot errors gracefully and reschedules', async () => {
      const { runtime, monitorStatsService, persistenceService } = createMocks();
      monitorStatsService.getStatsDate.mockResolvedValue(utcToday());

      runtime.start();
      await jest.advanceTimersByTimeAsync(0);

      // Make the snapshot fail at midnight
      persistenceService.upsertDailyStats.mockRejectedValueOnce(new Error('DB down'));

      const now = new Date();
      const midnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
      const msToMidnight = midnight.getTime() - now.getTime();

      await jest.advanceTimersByTimeAsync(msToMidnight + 100);

      // Should not crash — reschedules for next midnight
      runtime.stop();
    });

    it('handles non-Error midnight snapshot exception', async () => {
      const { runtime, monitorStatsService, persistenceService } = createMocks();
      monitorStatsService.getStatsDate.mockResolvedValue(utcToday());

      runtime.start();
      await jest.advanceTimersByTimeAsync(0);

      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      persistenceService.upsertDailyStats.mockRejectedValueOnce('raw string');

      const now = new Date();
      const midnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
      const msToMidnight = midnight.getTime() - now.getTime();

      await jest.advanceTimersByTimeAsync(msToMidnight + 100);

      runtime.stop();
    });

    it('falls back to utcToday when statsDate is null at midnight', async () => {
      const { runtime, monitorStatsService, persistenceService } = createMocks();
      monitorStatsService.getStatsDate.mockResolvedValue(utcToday());

      runtime.start();
      await jest.advanceTimersByTimeAsync(0);

      // At midnight, getStatsDate returns null
      monitorStatsService.getStatsDate.mockResolvedValue(null);

      const now = new Date();
      const midnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
      const msToMidnight = midnight.getTime() - now.getTime();

      await jest.advanceTimersByTimeAsync(msToMidnight + 100);

      expect(persistenceService.upsertDailyStats).toHaveBeenCalled();
      runtime.stop();
    });
  });

  describe('stop', () => {
    it('clears the scheduled timer', async () => {
      const { runtime, monitorStatsService } = createMocks();
      monitorStatsService.getStatsDate.mockResolvedValue(utcToday());

      runtime.start();
      await jest.advanceTimersByTimeAsync(0);

      runtime.stop();

      // No errors when advancing timers after stop
      await jest.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    });
  });
});
