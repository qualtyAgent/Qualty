import { SprintRepository, CreateSprintInput } from '../../src/sprinter/sprint.repository';

/**
 * Creates a SprintRepository with a mocked DrizzleDB.
 */
const createMockDb = () => {
  const returning = jest.fn().mockResolvedValue([]);
  const insertValues = jest.fn().mockReturnValue({ returning });
  const insert = jest.fn().mockReturnValue({ values: insertValues });
  const findFirst = jest.fn();

  const db = {
    insert: insert as any,
    query: { sprints: { findFirst } } as any,
  };

  const repo = new SprintRepository(db as any);

  return { repo, findFirst, insert, insertValues, returning };
};

// ====================================================================
// findLatestByAddress()
// ====================================================================

describe('SprintRepository.findLatestByAddress()', () => {
  test('returns row when found', async () => {
    const m = createMockDb();
    const fakeRow = { id: 'uuid-123', checks: [], token: {} };
    m.findFirst.mockResolvedValue(fakeRow);

    const result = await m.repo.findLatestByAddress('SoLAddr');

    expect(result).toBe(fakeRow);
    expect(m.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        with: { token: true },
      }),
    );
  });

  test('returns null when not found', async () => {
    const m = createMockDb();
    m.findFirst.mockResolvedValue(undefined);

    const result = await m.repo.findLatestByAddress('missing');

    expect(result).toBeNull();
  });
});

// ====================================================================
// create()
// ====================================================================

describe('SprintRepository.create()', () => {
  test('inserts with mapped fields and returns the row', async () => {
    const m = createMockDb();
    const fakeRow = { id: 'uuid-new' };
    m.returning.mockResolvedValue([fakeRow]);

    const input: CreateSprintInput = {
      address: 'SoLAddr',
      checks: [{ type: 'ca', status: 'match', summary: 'CA found' }],
      pagesVisited: ['https://example.com'],
      siteUnreachable: false,
      durationMs: 4321,
      domainCheckResult: { passed: true, domainType: 'custom' },
      error: 'Something went wrong',
    };

    const result = await m.repo.create(input);

    expect(result).toBe(fakeRow);
    const values = m.insertValues.mock.calls[0][0];
    expect(values.tokenAddress).toBe('SoLAddr');
    expect(values.checks).toBe(input.checks);
    expect(values.pagesVisited).toBe(input.pagesVisited);
    expect(values.siteUnreachable).toBe(false);
    expect(values.durationMs).toBe(4321);
    expect(values.domainCheckResult).toBe(input.domainCheckResult);
    expect(values.error).toBe('Something went wrong');
  });

  test('maps undefined error to null', async () => {
    const m = createMockDb();
    m.returning.mockResolvedValue([{}]);

    const input: CreateSprintInput = {
      address: 'SoLAddr',
      checks: [],
      pagesVisited: [],
      siteUnreachable: true,
      durationMs: 0,
      domainCheckResult: null,
    };

    await m.repo.create(input);

    const values = m.insertValues.mock.calls[0][0];
    expect(values.error).toBeNull();
  });

  test('maps null domainCheckResult through unchanged', async () => {
    const m = createMockDb();
    m.returning.mockResolvedValue([{}]);

    const input: CreateSprintInput = {
      address: 'SoLAddr',
      checks: [],
      pagesVisited: [],
      siteUnreachable: false,
      durationMs: 100,
      domainCheckResult: null,
    };

    await m.repo.create(input);

    const values = m.insertValues.mock.calls[0][0];
    expect(values.domainCheckResult).toBeNull();
  });
});
