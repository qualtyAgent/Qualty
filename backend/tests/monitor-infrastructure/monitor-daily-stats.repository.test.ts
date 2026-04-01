import { MonitorDailyStatsRepository } from '../../src/monitor-infrastructure/monitor-daily-stats.repository';

const createMockDb = () => {
  const onConflictDoUpdate = jest.fn().mockResolvedValue(undefined);
  const insertValues = jest.fn().mockReturnValue({ onConflictDoUpdate });
  const insert = jest.fn().mockReturnValue({ values: insertValues });

  const db = { insert } as any;
  const repo = new MonitorDailyStatsRepository(db);

  return { repo, insert, insertValues, onConflictDoUpdate };
};

describe('MonitorDailyStatsRepository', () => {
  describe('upsert()', () => {
    it('inserts with onConflictDoUpdate', async () => {
      const { repo, insertValues, onConflictDoUpdate } = createMockDb();
      const stats = { totalLaunched: 100, utilityDetected: 10, verifiedCount: 3, droppedCount: 7 };

      await repo.upsert('2026-03-25', stats);

      expect(insertValues).toHaveBeenCalledWith({
        date: '2026-03-25',
        totalLaunched: 100,
        utilityDetected: 10,
        verifiedCount: 3,
        droppedCount: 7,
      });
      expect(onConflictDoUpdate).toHaveBeenCalled();
    });
  });
});
