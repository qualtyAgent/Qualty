import { MonitorSnapshotService } from '../../src/monitor/monitor-snapshot.service';

const createMocks = () => {
  const monitorState = {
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

  const service = new MonitorSnapshotService(monitorState as any, persistenceService as any);

  return { service, monitorState, persistenceService };
};

/** Returns today's UTC date as YYYY-MM-DD (mirrors the service's internal helper). */
const utcToday = (): string => new Date().toISOString().slice(0, 10);

describe('MonitorSnapshotService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(async () => {
    jest.useRealTimers();
  });

  describe('catch-up on start', () => {
    it('initializes stats date when none exists', async () => {
      const { service, monitorState } = createMocks();
      monitorState.getStatsDate.mockResolvedValue(null);

      service.start();
      await jest.advanceTimersByTimeAsync(0);

      expect(monitorState.setStatsDate).toHaveBeenCalledWith(utcToday());
      expect(monitorState.resetTodayStats).not.toHaveBeenCalled();

      await service.onModuleDestroy();
    });

    it('snapshots and resets when stats date is in the past', async () => {
      const { service, monitorState, persistenceService } = createMocks();
      monitorState.getStatsDate.mockResolvedValue('2020-01-01');

      service.start();
      await jest.advanceTimersByTimeAsync(0);

      expect(persistenceService.upsertDailyStats).toHaveBeenCalledWith(
        '2020-01-01',
        expect.objectContaining({
          totalLaunched: 100,
          utilityDetected: 10,
        }),
      );
      expect(monitorState.resetTodayStats).toHaveBeenCalled();
      expect(monitorState.setStatsDate).toHaveBeenCalledWith(utcToday());

      await service.onModuleDestroy();
    });

    it('does not snapshot when stats date is today', async () => {
      const { service, monitorState, persistenceService } = createMocks();
      monitorState.getStatsDate.mockResolvedValue(utcToday());

      service.start();
      await jest.advanceTimersByTimeAsync(0);

      expect(persistenceService.upsertDailyStats).not.toHaveBeenCalled();
      expect(monitorState.resetTodayStats).not.toHaveBeenCalled();

      await service.onModuleDestroy();
    });

    it('handles catch-up errors gracefully', async () => {
      const { service, monitorState } = createMocks();
      monitorState.getStatsDate.mockRejectedValue(new Error('Valkey down'));

      service.start();
      await jest.advanceTimersByTimeAsync(0);

      // Should not crash — continues to schedule midnight
      await service.onModuleDestroy();
    });

    it('handles non-Error catch-up exceptions', async () => {
      const { service, monitorState } = createMocks();
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      monitorState.getStatsDate.mockRejectedValue('raw string');

      service.start();
      await jest.advanceTimersByTimeAsync(0);

      await service.onModuleDestroy();
    });
  });

  describe('midnight scheduling', () => {
    it('schedules next snapshot at midnight UTC', async () => {
      const { service, monitorState, persistenceService } = createMocks();
      monitorState.getStatsDate.mockResolvedValue(utcToday());

      service.start();
      await jest.advanceTimersByTimeAsync(0);

      // Advance to just past midnight
      const now = new Date();
      const midnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
      const msToMidnight = midnight.getTime() - now.getTime();

      // Reset mocks before midnight fires
      persistenceService.upsertDailyStats.mockClear();
      monitorState.resetTodayStats.mockClear();

      await jest.advanceTimersByTimeAsync(msToMidnight + 100);

      expect(persistenceService.upsertDailyStats).toHaveBeenCalled();
      expect(monitorState.resetTodayStats).toHaveBeenCalled();

      await service.onModuleDestroy();
    });

    it('handles midnight snapshot errors gracefully and reschedules', async () => {
      const { service, monitorState, persistenceService } = createMocks();
      monitorState.getStatsDate.mockResolvedValue(utcToday());

      service.start();
      await jest.advanceTimersByTimeAsync(0);

      // Make the snapshot fail at midnight
      persistenceService.upsertDailyStats.mockRejectedValueOnce(new Error('DB down'));

      const now = new Date();
      const midnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
      const msToMidnight = midnight.getTime() - now.getTime();

      await jest.advanceTimersByTimeAsync(msToMidnight + 100);

      // Should not crash — reschedules for next midnight
      await service.onModuleDestroy();
    });

    it('handles non-Error midnight snapshot exception', async () => {
      const { service, monitorState, persistenceService } = createMocks();
      monitorState.getStatsDate.mockResolvedValue(utcToday());

      service.start();
      await jest.advanceTimersByTimeAsync(0);

      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      persistenceService.upsertDailyStats.mockRejectedValueOnce('raw string');

      const now = new Date();
      const midnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
      const msToMidnight = midnight.getTime() - now.getTime();

      await jest.advanceTimersByTimeAsync(msToMidnight + 100);

      await service.onModuleDestroy();
    });

    it('falls back to utcToday when statsDate is null at midnight', async () => {
      const { service, monitorState, persistenceService } = createMocks();
      monitorState.getStatsDate.mockResolvedValue(utcToday());

      service.start();
      await jest.advanceTimersByTimeAsync(0);

      // At midnight, getStatsDate returns null
      monitorState.getStatsDate.mockResolvedValue(null);

      const now = new Date();
      const midnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
      const msToMidnight = midnight.getTime() - now.getTime();

      await jest.advanceTimersByTimeAsync(msToMidnight + 100);

      expect(persistenceService.upsertDailyStats).toHaveBeenCalled();
      await service.onModuleDestroy();
    });
  });

  describe('onModuleDestroy', () => {
    it('clears the scheduled timer', async () => {
      const { service, monitorState } = createMocks();
      monitorState.getStatsDate.mockResolvedValue(utcToday());

      service.start();
      await jest.advanceTimersByTimeAsync(0);

      await service.onModuleDestroy();

      // No errors when advancing timers after destroy
      await jest.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    });
  });
});
