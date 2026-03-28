import { MonitoredTokenRepository } from '../../src/monitor-infrastructure/monitored-token.repository';
import { MonitoredTokenStatus } from '../../src/types/monitor-status';

const createMockDb = () => {
  const onConflictDoNothing = jest.fn().mockResolvedValue(undefined);
  const insertValues = jest.fn().mockReturnValue({ onConflictDoNothing });
  const insert = jest.fn().mockReturnValue({ values: insertValues });

  const whereUpdate = jest.fn().mockResolvedValue(undefined);
  const updateSet = jest.fn().mockReturnValue({ where: whereUpdate });
  const update = jest.fn().mockReturnValue({ set: updateSet });

  const whereDelete = jest.fn().mockResolvedValue(undefined);
  const deleteFn = jest.fn().mockReturnValue({ where: whereDelete });

  const findFirst = jest.fn();
  const findMany = jest.fn();

  // findPaginated uses a builder chain: select().from().leftJoin().where().orderBy().offset().limit().then()
  const thenFn = jest.fn().mockResolvedValue([]);
  const limit = jest.fn().mockReturnValue({ then: thenFn });
  const offset = jest.fn().mockReturnValue({ limit });
  const orderBy = jest.fn().mockReturnValue({ offset });
  const where = jest.fn().mockReturnValue({ orderBy });
  const leftJoin = jest.fn().mockReturnValue({ where });
  const from = jest.fn().mockReturnValue({ leftJoin });

  // count query: select().from().leftJoin().where()
  const countWhere = jest.fn().mockResolvedValue([{ total: 0 }]);
  const countLeftJoin = jest.fn().mockReturnValue({ where: countWhere });
  const countFrom = jest.fn().mockReturnValue({ leftJoin: countLeftJoin });

  const select = jest
    .fn()
    .mockReturnValueOnce({ from }) // items query
    .mockReturnValueOnce({ from: countFrom }); // count query

  const db = {
    insert,
    update,
    delete: deleteFn,
    select,
    query: { monitoredTokens: { findFirst, findMany } } as any,
  };

  const repo = new MonitoredTokenRepository(db as any);

  return {
    repo,
    db,
    insert,
    insertValues,
    onConflictDoNothing,
    update,
    updateSet,
    whereUpdate,
    deleteFn,
    whereDelete,
    findFirst,
    findMany,
    select,
    thenFn,
  };
};

describe('MonitoredTokenRepository', () => {
  describe('create()', () => {
    it('inserts with onConflictDoNothing', async () => {
      const { repo, insert, insertValues, onConflictDoNothing } = createMockDb();

      await repo.create('addr1');

      expect(insert).toHaveBeenCalled();
      expect(insertValues).toHaveBeenCalledWith({ address: 'addr1', status: MonitoredTokenStatus.Monitoring });
      expect(onConflictDoNothing).toHaveBeenCalled();
    });
  });

  describe('updateStatus()', () => {
    it('updates status and updatedAt', async () => {
      const { repo, update, updateSet } = createMockDb();

      await repo.updateStatus('addr1', MonitoredTokenStatus.InQueue);

      expect(update).toHaveBeenCalled();
      expect(updateSet).toHaveBeenCalledWith(
        expect.objectContaining({ status: MonitoredTokenStatus.InQueue, updatedAt: expect.any(Date) }),
      );
    });
  });

  describe('remove()', () => {
    it('deletes by address', async () => {
      const { repo, deleteFn } = createMockDb();

      await repo.remove('addr1');

      expect(deleteFn).toHaveBeenCalled();
    });
  });

  describe('findStatus()', () => {
    it('returns status when found', async () => {
      const { repo, findFirst } = createMockDb();
      findFirst.mockResolvedValue({ status: 'monitoring' });

      const result = await repo.findStatus('addr1');

      expect(result).toBe('monitoring');
      expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ columns: { status: true } }));
    });

    it('returns null when not found', async () => {
      const { repo, findFirst } = createMockDb();
      findFirst.mockResolvedValue(undefined);

      const result = await repo.findStatus('missing');

      expect(result).toBeNull();
    });
  });

  describe('findByAddress()', () => {
    it('returns row when found', async () => {
      const { repo, findFirst } = createMockDb();
      const fakeRow = { address: 'addr1', status: 'monitoring', token: {} };
      findFirst.mockResolvedValue(fakeRow);

      const result = await repo.findByAddress('addr1');

      expect(result).toBe(fakeRow);
      expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ with: { token: true } }));
    });

    it('returns null when not found', async () => {
      const { repo, findFirst } = createMockDb();
      findFirst.mockResolvedValue(undefined);

      const result = await repo.findByAddress('missing');

      expect(result).toBeNull();
    });
  });

  describe('findPaginated()', () => {
    it('queries with pagination params and maps rows', async () => {
      const { repo, thenFn } = createMockDb();
      // The .then() mapper receives raw join rows and restructures them
      thenFn.mockImplementation((mapper: (rows: any[]) => any) =>
        Promise.resolve(
          mapper([
            {
              monitored_tokens: { address: 'addr1', status: 'monitoring' },
              tokens: { symbol: 'TST', name: 'Test' },
            },
          ]),
        ),
      );

      const result = await repo.findPaginated({ page: 0, limit: 20 });

      expect(result.items).toEqual([
        { address: 'addr1', status: 'monitoring', token: { symbol: 'TST', name: 'Test' } },
      ]);
      expect(result.total).toBe(0);
    });

    it('passes multi-status filter condition when provided', async () => {
      const m = createMockDb();
      m.thenFn.mockImplementation((mapper: (rows: any[]) => any) => Promise.resolve(mapper([])));

      await m.repo.findPaginated(
        { page: 0, limit: 20 },
        { status: [MonitoredTokenStatus.Monitoring, MonitoredTokenStatus.Failed] },
      );

      // Verifies the query was built (no assertion on internal drizzle calls — just that it doesn't throw)
    });

    it('accepts search filter without throwing', async () => {
      const m = createMockDb();
      m.thenFn.mockImplementation((mapper: (rows: any[]) => any) => Promise.resolve(mapper([])));

      await m.repo.findPaginated({ page: 0, limit: 20 }, { search: 'bonk' });
    });

    it('accepts sort params without throwing', async () => {
      const m = createMockDb();
      m.thenFn.mockImplementation((mapper: (rows: any[]) => any) => Promise.resolve(mapper([])));

      await m.repo.findPaginated({ page: 0, limit: 20 }, { sortBy: 'updatedAt', sortOrder: 'asc' });
    });
  });

  describe('findActiveForWatchlist()', () => {
    it('returns monitoring tokens', async () => {
      const { repo, findMany } = createMockDb();
      const fakeRows = [{ address: 'addr1', token: {} }];
      findMany.mockResolvedValue(fakeRows);

      const result = await repo.findActiveForWatchlist();

      expect(result).toBe(fakeRows);
    });
  });
});
