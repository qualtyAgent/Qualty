import { ClaimVerdictRepository } from '../../src/claim/claim-verdict.repository';
import type { ClaimRow } from '../../src/claim/claim.converters';

// ====================================================================
// ClaimVerdictRepository.saveVerdicts() — verdict-to-claim matching.
//
// The method takes a list of ClaimRow objects and ClaimVerdict objects,
// matches each verdict to its claim by text, and inserts verdict rows
// linking each to both the verification and the claim.
// ====================================================================

/** Helper — builds a minimal ClaimRow with a given id and claim text. */
const makeClaimRow = (id: number, claim: string, passCondition: string, position = 0): ClaimRow =>
  ({
    id,
    claim,
    passCondition,
    position,
    platform: 'web',
    lanes: ['ui'],
    tokenAddress: 'So1anaAddr3ss',
    createdAt: new Date(),
    updatedAt: new Date(),
  }) as ClaimRow;

/** Creates a mock DrizzleDB with insert/returning stubs. */
const createMockDb = () => {
  const returning = jest.fn().mockResolvedValue([]);
  const insertValues = jest.fn().mockReturnValue({ returning });
  const insert = jest.fn().mockReturnValue({ values: insertValues });

  const db = {
    insert: insert as any,
    query: {
      claimVerdicts: { findMany: jest.fn().mockResolvedValue([]) },
      claims: { findMany: jest.fn().mockResolvedValue([]) },
    } as any,
  };

  const repo = new ClaimVerdictRepository(db as any);
  const mockLogger = { warn: jest.fn(), log: jest.fn(), error: jest.fn() };
  Object.assign(repo, { logger: mockLogger });

  return { repo, insert, insertValues, returning, mockLogger };
};

describe('ClaimVerdictRepository.saveVerdicts()', () => {
  test('matches verdicts to claims by claim text and creates verdict rows', async () => {
    const claims = [
      makeClaimRow(1, 'Token swap', 'Pass if swap returns a quote', 0),
      makeClaimRow(2, 'Staking rewards', 'Pass if staking APY is displayed', 1),
    ];
    const { repo, insertValues, returning } = createMockDb();
    returning.mockResolvedValue([{ id: 10 }, { id: 11 }]);

    await repo.saveVerdicts(42, claims, [
      {
        claim: 'Token swap',
        status: 'verified',
        evidence: 'Swap returned a quote',
        reasonCode: 'REAL_OUTPUT_OBSERVED',
        confidence: 0.95,
      },
      {
        claim: 'Staking rewards',
        status: 'larp',
        evidence: 'No staking page found',
        reasonCode: 'NEGATIVE_PROOF',
        confidence: 0.8,
      },
    ]);

    const values = insertValues.mock.calls[0][0];
    expect(values).toHaveLength(2);

    expect(values[0].status).toBe('verified');
    expect(values[0].evidence).toBe('Swap returned a quote');
    expect(values[0].reasonCode).toBe('REAL_OUTPUT_OBSERVED');
    expect(values[0].confidence).toBe(0.95);
    expect(values[0].claimId).toBe(1);

    expect(values[1].status).toBe('larp');
    expect(values[1].claimId).toBe(2);
  });

  test('skips verdicts that do not match any claim text', async () => {
    const claims = [makeClaimRow(1, 'Token swap', 'Pass if swap returns a quote', 0)];
    const { repo, insertValues, returning } = createMockDb();
    returning.mockResolvedValue([{ id: 10 }]);

    await repo.saveVerdicts(42, claims, [
      {
        claim: 'Token swap',
        status: 'verified' as const,
        evidence: 'Works',
        reasonCode: 'REAL_OUTPUT_OBSERVED' as const,
        confidence: 0.85,
      },
      {
        claim: 'Non-existent claim',
        status: 'larp' as const,
        evidence: 'Missing',
        reasonCode: 'NEGATIVE_PROOF' as const,
        confidence: 0.7,
      },
    ]);

    const values = insertValues.mock.calls[0][0];
    expect(values).toHaveLength(1);
    expect(values[0].claimId).toBe(1);
  });

  test('does not call insert when no verdicts match', async () => {
    const claims = [makeClaimRow(1, 'Token swap', 'Pass if swap returns a quote', 0)];
    const { repo, insert } = createMockDb();

    await repo.saveVerdicts(42, claims, [
      {
        claim: 'Completely different claim',
        status: 'verified' as const,
        evidence: 'N/A',
        reasonCode: 'REAL_OUTPUT_OBSERVED' as const,
        confidence: 0.85,
      },
    ]);

    expect(insert).not.toHaveBeenCalled();
  });

  test('handles empty verdicts array without calling insert', async () => {
    const claims = [makeClaimRow(1, 'Token swap', 'Pass if swap returns a quote', 0)];
    const { repo, insert } = createMockDb();

    await repo.saveVerdicts(42, claims, []);

    expect(insert).not.toHaveBeenCalled();
  });
});
