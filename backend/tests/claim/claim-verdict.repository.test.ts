import { ClaimVerdictRepository } from '../../src/claim/claim-verdict.repository';
import type { ClaimRow } from '../../src/claim/claim.converters';

/**
 * Creates a ClaimVerdictRepository with a mocked DrizzleDB.
 */
const createMockDb = () => {
  const returning = jest.fn().mockResolvedValue([]);
  const insertValues = jest.fn().mockReturnValue({ returning });
  const insert = jest.fn().mockReturnValue({ values: insertValues });

  // select().from().innerJoin().where().orderBy() chain for findAllForToken
  const selectOrderBy = jest.fn().mockResolvedValue([]);
  const selectWhere = jest.fn().mockReturnValue({ orderBy: selectOrderBy });
  const selectInnerJoin = jest.fn().mockReturnValue({ where: selectWhere });
  const selectFrom = jest.fn().mockReturnValue({ innerJoin: selectInnerJoin });
  const select = jest.fn().mockReturnValue({ from: selectFrom });

  const db = {
    insert: insert as any,
    select: select as any,
  };

  const repo = new ClaimVerdictRepository(db as any);

  return { repo, db, select, selectOrderBy, insert, insertValues, returning };
};

/** Helper — builds a minimal ClaimRow for testing. */
const makeClaimRow = (id: number, claim: string, position = 0): ClaimRow =>
  ({
    id,
    claim,
    passCondition: 'pass condition',
    position,
    platform: 'web',
    lanes: ['ui'],
    tokenAddress: 'So1anaAddr3ss',
    createdAt: new Date(),
    updatedAt: new Date(),
  }) as ClaimRow;

// ====================================================================
// findAllForToken
// ====================================================================

describe('ClaimVerdictRepository.findAllForToken()', () => {
  test('returns empty array when no verdicts exist', async () => {
    const { repo, selectOrderBy } = createMockDb();
    selectOrderBy.mockResolvedValue([]);

    const result = await repo.findAllForToken('So1anaAddr3ss');

    expect(result).toEqual([]);
  });

  test('maps joined rows to ClaimVerdictWithClaim shape', async () => {
    const { repo, selectOrderBy } = createMockDb();
    const claimData = { id: 1, claim: 'Token swap', position: 0 };
    const verdictData = { id: 10, status: 'verified', claimId: 1 };
    selectOrderBy.mockResolvedValue([{ claim_verdicts: verdictData, claims: claimData }]);

    const result = await repo.findAllForToken('So1anaAddr3ss');

    expect(result).toHaveLength(1);
    expect(result[0].status).toBe('verified');
    expect(result[0].claim.claim).toBe('Token swap');
  });
});

// ====================================================================
// saveVerdicts
// ====================================================================

describe('ClaimVerdictRepository.saveVerdicts()', () => {
  test('creates verdict rows for matching claims', async () => {
    const { repo, insertValues, returning } = createMockDb();
    returning.mockResolvedValue([{ id: 1 }]);

    const claims = [makeClaimRow(1, 'Token swap', 0)];
    const verdicts = [
      {
        claim: 'Token swap',
        status: 'verified' as const,
        evidence: 'Works',
        reasonCode: 'REAL_OUTPUT_OBSERVED' as const,
        confidence: 0.85,
      },
    ];

    await repo.saveVerdicts(42, claims, verdicts);

    const values = insertValues.mock.calls[0][0];
    expect(values).toHaveLength(1);
    expect(values[0].status).toBe('verified');
    expect(values[0].evidence).toBe('Works');
    expect(values[0].claimId).toBe(1);
    expect(values[0].verificationId).toBe(42);
  });

  test('warns and skips verdicts for unknown claim text', async () => {
    const { repo, insert } = createMockDb();
    const warnSpy = jest.spyOn((repo as any).logger, 'warn').mockImplementation(() => {});

    const claims = [makeClaimRow(1, 'Token swap', 0)];
    const verdicts = [
      {
        claim: 'Unknown claim',
        status: 'larp' as const,
        evidence: 'Missing',
        reasonCode: 'NEGATIVE_PROOF' as const,
        confidence: 0.7,
      },
    ];

    await repo.saveVerdicts(42, claims, verdicts);

    expect(warnSpy).toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
  });

  test('returns empty array when verdict list is empty', async () => {
    const { repo, insert } = createMockDb();
    const claims = [makeClaimRow(1, 'Token swap', 0)];

    const result = await repo.saveVerdicts(42, claims, []);

    expect(result).toEqual([]);
    expect(insert).not.toHaveBeenCalled();
  });
});
