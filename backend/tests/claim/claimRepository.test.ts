import { ClaimRepository } from '../../src/claim/claim.repository';
import { ClaimPlatform } from '../../src/types/claim';

/**
 * Creates a ClaimRepository with a mocked DrizzleDB.
 */
const createMockDb = () => {
  const returning = jest.fn().mockResolvedValue([]);
  const insertValues = jest.fn().mockReturnValue({ returning });
  const insert = jest.fn().mockReturnValue({ values: insertValues });
  const findMany = jest.fn().mockResolvedValue([]);

  const db = {
    insert: insert as any,
    query: { claims: { findMany } } as any,
  };

  const repo = new ClaimRepository(db as any);

  return { repo, db, findMany, insert, insertValues, returning };
};

// ====================================================================
// findByTokenAddress
// ====================================================================

describe('ClaimRepository.findByTokenAddress()', () => {
  test('queries claims with Drizzle relational API', async () => {
    const { repo, findMany } = createMockDb();

    await repo.findByTokenAddress('So1anaAddr3ss');

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.anything(),
      }),
    );
  });

  test('returns empty array when no claims exist', async () => {
    const { repo } = createMockDb();

    const result = await repo.findByTokenAddress('unknown-addr');

    expect(result).toEqual([]);
  });

  test('returns claim rows from the database', async () => {
    const { repo, findMany } = createMockDb();
    const rows = [
      { id: 1, claim: 'Token swap', position: 0 },
      { id: 2, claim: 'Staking rewards', position: 1 },
    ];
    findMany.mockResolvedValue(rows);

    const result = await repo.findByTokenAddress('So1anaAddr3ss');

    expect(result).toHaveLength(2);
    expect(result[0].claim).toBe('Token swap');
    expect(result[1].claim).toBe('Staking rewards');
  });
});

// ====================================================================
// saveClaimsForToken
// ====================================================================

describe('ClaimRepository.saveClaimsForToken()', () => {
  test('builds rows with correct position, claim, and passCondition', async () => {
    const { repo, insertValues, returning } = createMockDb();
    returning.mockResolvedValue([{ id: 1 }, { id: 2 }]);

    await repo.saveClaimsForToken('So1anaAddr3ss', [
      {
        claim: 'Token swap',
        passCondition: 'Pass if swap returns a quote',
        platform: ClaimPlatform.Web,
        lanes: ['ui'],
      },
      {
        claim: 'Staking rewards',
        passCondition: 'Pass if staking APY is displayed',
        platform: ClaimPlatform.Web,
        lanes: ['ui'],
      },
    ]);

    const values = insertValues.mock.calls[0][0];
    expect(values).toHaveLength(2);

    expect(values[0].position).toBe(0);
    expect(values[0].claim).toBe('Token swap');
    expect(values[0].passCondition).toBe('Pass if swap returns a quote');
    expect(values[0].tokenAddress).toBe('So1anaAddr3ss');

    expect(values[1].position).toBe(1);
    expect(values[1].claim).toBe('Staking rewards');
  });

  test('sets tokenAddress on each row', async () => {
    const { repo, insertValues, returning } = createMockDb();
    returning.mockResolvedValue([{}]);

    await repo.saveClaimsForToken('So1anaAddr3ss', [
      {
        claim: 'Token swap',
        passCondition: 'Pass if swap returns a quote',
        platform: ClaimPlatform.Web,
        lanes: ['ui'],
      },
    ]);

    const values = insertValues.mock.calls[0][0];
    expect(values[0].tokenAddress).toBe('So1anaAddr3ss');
  });

  test('handles empty claims array', async () => {
    const { repo, insert } = createMockDb();

    const result = await repo.saveClaimsForToken('So1anaAddr3ss', []);

    expect(result).toEqual([]);
    expect(insert).not.toHaveBeenCalled();
  });

  test('calls normalizeLanes before inserting', async () => {
    const { repo, insertValues, returning } = createMockDb();
    returning.mockResolvedValue([{}]);

    await repo.saveClaimsForToken('So1anaAddr3ss', [
      {
        claim: 'Stake SOL',
        passCondition: 'Pass if staking TX succeeds',
        platform: ClaimPlatform.Web,
        lanes: ['wallet-transact'],
      },
    ]);

    const values = insertValues.mock.calls[0][0];
    // normalizeLanes adds wallet-connect when wallet-transact is present
    expect(values[0].lanes).toContain('wallet-transact');
    expect(values[0].lanes).toContain('wallet-connect');
  });
});
