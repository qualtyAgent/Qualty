import { ClaimService } from '../../src/claim/claim.service';
import type { ClaimRow, ClaimVerdictWithClaim } from '../../src/claim/claim.converters';
import { ClaimVerdict } from '../../src/types/verification';

// ====================================================================
// ClaimService.findBestVerdicts() — best-verdict aggregation across runs.
//
// For each claim on a token, if any verification run ever returned
// `verified`, that verdict is preferred. Otherwise the most recent
// verdict (highest id) wins.
// ====================================================================

/** Helper — creates a ClaimRow with a given id and text. */
const makeClaimRow = (id: number, claim: string): ClaimRow =>
  ({
    id,
    claim,
    passCondition: 'pass condition',
    position: 0,
    platform: 'web',
    lanes: ['ui'],
    tokenAddress: 'addr',
    createdAt: new Date(),
    updatedAt: new Date(),
  }) as ClaimRow;

/** Helper — creates a ClaimVerdictWithClaim row. */
const makeVerdictRow = (id: number, claimRow: ClaimRow, verdict: Partial<ClaimVerdict>): ClaimVerdictWithClaim =>
  ({
    id,
    status: verdict.status ?? 'inconclusive',
    evidence: verdict.evidence ?? 'Test evidence',
    reasonCode: verdict.reasonCode ?? 'REAL_OUTPUT_OBSERVED',
    confidence: verdict.confidence ?? 0.85,
    claimId: claimRow.id,
    verificationId: 1,
    claim: claimRow,
    createdAt: new Date(),
    updatedAt: new Date(),
  }) as ClaimVerdictWithClaim;

/** Creates a ClaimService with mocked dependencies. */
const createService = (findAllForTokenResult: ClaimVerdictWithClaim[]): ClaimService => {
  const mockClaimVerdictRepo = {
    findAllForToken: jest.fn().mockResolvedValue(findAllForTokenResult),
    saveVerdicts: jest.fn(),
  };
  const mockClaimRepo = {
    findByTokenAddress: jest.fn().mockResolvedValue([]),
    saveClaimsForToken: jest.fn(),
  };
  return new ClaimService(mockClaimRepo as any, mockClaimVerdictRepo as any);
};

describe('ClaimService.findBestVerdicts()', () => {
  const claim1 = makeClaimRow(1, 'Token swap');
  const claim2 = makeClaimRow(2, 'Staking rewards');

  test('returns empty array when no verdicts exist for the token', async () => {
    const service = createService([]);
    const result = await service.findBestVerdicts('SomeAddress');
    expect(result).toEqual([]);
  });

  test('returns latest verdicts when there is only one run', async () => {
    const verdicts = [
      makeVerdictRow(2, claim2, { status: 'larp', evidence: 'No staking page' }),
      makeVerdictRow(1, claim1, { status: 'verified', evidence: 'Swap worked' }),
    ];
    const service = createService(verdicts);

    const result = await service.findBestVerdicts('SomeAddress');

    expect(result).toHaveLength(2);
    expect(result.find((v) => v.claim === 'Token swap')?.status).toBe('verified');
    expect(result.find((v) => v.claim === 'Staking rewards')?.status).toBe('larp');
  });

  test('picks verified from an older run over inconclusive from the latest run', async () => {
    const verdicts = [
      makeVerdictRow(20, claim1, { status: 'inconclusive', evidence: 'Site timed out' }),
      makeVerdictRow(10, claim1, { status: 'verified', evidence: 'Swap worked' }),
    ];
    const service = createService(verdicts);

    const result = await service.findBestVerdicts('SomeAddress');

    expect(result).toHaveLength(1);
    expect(result[0].status).toBe('verified');
    expect(result[0].evidence).toBe('Swap worked');
  });

  test('uses latest verdict when no run returned verified', async () => {
    const verdicts = [
      makeVerdictRow(20, claim1, { status: 'untestable', evidence: 'Auth required' }),
      makeVerdictRow(10, claim1, { status: 'inconclusive', evidence: 'Site timed out' }),
    ];
    const service = createService(verdicts);

    const result = await service.findBestVerdicts('SomeAddress');

    expect(result).toHaveLength(1);
    expect(result[0].status).toBe('untestable');
    expect(result[0].evidence).toBe('Auth required');
  });

  test('handles mixed scenario: one claim verified in old run, another not', async () => {
    const verdicts = [
      makeVerdictRow(22, claim2, { status: 'larp', evidence: 'No staking page' }),
      makeVerdictRow(21, claim1, { status: 'inconclusive', evidence: 'Site timed out' }),
      makeVerdictRow(12, claim2, { status: 'untestable', evidence: 'Login wall' }),
      makeVerdictRow(11, claim1, { status: 'verified', evidence: 'Swap worked' }),
    ];
    const service = createService(verdicts);

    const result = await service.findBestVerdicts('SomeAddress');

    expect(result).toHaveLength(2);
    const swapVerdict = result.find((v) => v.claim === 'Token swap');
    const stakingVerdict = result.find((v) => v.claim === 'Staking rewards');

    expect(swapVerdict?.status).toBe('verified');
    expect(swapVerdict?.evidence).toBe('Swap worked');

    expect(stakingVerdict?.status).toBe('larp');
    expect(stakingVerdict?.evidence).toBe('No staking page');
  });

  test('larp does not take priority over a later inconclusive (only verified is sticky)', async () => {
    const verdicts = [
      makeVerdictRow(20, claim1, { status: 'inconclusive', evidence: 'Flaky result' }),
      makeVerdictRow(10, claim1, { status: 'larp', evidence: 'Feature missing' }),
    ];
    const service = createService(verdicts);

    const result = await service.findBestVerdicts('SomeAddress');

    expect(result).toHaveLength(1);
    expect(result[0].status).toBe('inconclusive');
  });
});
