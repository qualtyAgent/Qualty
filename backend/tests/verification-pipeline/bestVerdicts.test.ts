import { ClaimEntity } from '../../src/infrastructure/persistence/entities/claim.entity';
import { ClaimVerdictEntity } from '../../src/infrastructure/persistence/entities/claim-verdict.entity';
import { ClaimService } from '../../src/services/claim.service';
import { ClaimVerdict } from '../../src/types/verification';

// ====================================================================
// ClaimService.findBestVerdicts() — best-verdict aggregation across runs.
//
// For each claim on a token, if any verification run ever returned
// `verified`, that verdict is preferred. Otherwise the most recent
// verdict (highest id) wins.
// ====================================================================

// Helper — creates a ClaimEntity with a given id and text
const makeClaimEntity = (id: number, claim: string): ClaimEntity => {
  const entity = new ClaimEntity(0, claim, 'pass condition');
  Object.assign(entity, { id });
  return entity;
};

// Helper — creates a ClaimVerdictEntity with a linked ClaimEntity
const makeVerdictEntity = (
  id: number,
  claimEntity: ClaimEntity,
  verdict: Partial<ClaimVerdict>,
): ClaimVerdictEntity =>
  Object.assign(new ClaimVerdictEntity(), {
    id,
    status: verdict.status ?? 'inconclusive',
    evidence: verdict.evidence ?? null,
    reasonCode: verdict.reasonCode ?? null,
    confidence: verdict.confidence ?? null,
    claim: claimEntity,
  });

// Creates a ClaimService with mocked dependencies.
// Only the claimVerdictRepository.findAllForToken method matters for these tests.
const createService = (findAllForTokenResult: ClaimVerdictEntity[]): ClaimService => {
  const mockClaimVerdictRepo = {
    findAllForToken: jest.fn().mockResolvedValue(findAllForTokenResult),
    saveVerdicts: jest.fn(),
  };
  const mockClaimRepo = {
    findByTokenAddress: jest.fn().mockResolvedValue([]),
    saveClaimsForToken: jest.fn(),
  };
  const mockTwitterAgent = { analyze: jest.fn() };

  // Bypass DI — construct manually with mocked dependencies
  const service = Object.create(ClaimService.prototype) as ClaimService;
  Object.assign(service, {
    twitterAgentService: mockTwitterAgent,
    claimRepository: mockClaimRepo,
    claimVerdictRepository: mockClaimVerdictRepo,
  });

  return service;
};

describe('ClaimService.findBestVerdicts()', () => {
  const claim1 = makeClaimEntity(1, 'Token swap');
  const claim2 = makeClaimEntity(2, 'Staking rewards');

  test('returns empty array when no verdicts exist for the token', async () => {
    const service = createService([]);
    const result = await service.findBestVerdicts('SomeAddress');
    expect(result).toEqual([]);
  });

  test('returns latest verdicts when there is only one run', async () => {
    // Single run: claim1=verified, claim2=larp — ordered by id DESC
    const verdicts = [
      makeVerdictEntity(2, claim2, { status: 'larp', evidence: 'No staking page' }),
      makeVerdictEntity(1, claim1, { status: 'verified', evidence: 'Swap worked' }),
    ];
    const service = createService(verdicts);

    const result = await service.findBestVerdicts('SomeAddress');

    expect(result).toHaveLength(2);
    expect(result.find((v) => v.claim === 'Token swap')?.status).toBe('verified');
    expect(result.find((v) => v.claim === 'Staking rewards')?.status).toBe('larp');
  });

  test('picks verified from an older run over inconclusive from the latest run', async () => {
    // Run 2 (latest, higher IDs): claim1=inconclusive
    // Run 1 (older, lower IDs):   claim1=verified
    // Ordered by id DESC — run 2 first, then run 1
    const verdicts = [
      makeVerdictEntity(20, claim1, { status: 'inconclusive', evidence: 'Site timed out' }),
      makeVerdictEntity(10, claim1, { status: 'verified', evidence: 'Swap worked' }),
    ];
    const service = createService(verdicts);

    const result = await service.findBestVerdicts('SomeAddress');

    expect(result).toHaveLength(1);
    expect(result[0].status).toBe('verified');
    expect(result[0].evidence).toBe('Swap worked');
  });

  test('uses latest verdict when no run returned verified', async () => {
    // Run 2 (latest): claim1=untestable
    // Run 1 (older):  claim1=inconclusive
    const verdicts = [
      makeVerdictEntity(20, claim1, { status: 'untestable', evidence: 'Auth required' }),
      makeVerdictEntity(10, claim1, { status: 'inconclusive', evidence: 'Site timed out' }),
    ];
    const service = createService(verdicts);

    const result = await service.findBestVerdicts('SomeAddress');

    expect(result).toHaveLength(1);
    // Most recent (id=20) should win since neither is verified
    expect(result[0].status).toBe('untestable');
    expect(result[0].evidence).toBe('Auth required');
  });

  test('handles mixed scenario: one claim verified in old run, another not', async () => {
    // claim1: run 2 (inconclusive), run 1 (verified) → should pick verified
    // claim2: run 2 (larp), run 1 (untestable) → should pick larp (most recent)
    const verdicts = [
      makeVerdictEntity(22, claim2, { status: 'larp', evidence: 'No staking page' }),
      makeVerdictEntity(21, claim1, { status: 'inconclusive', evidence: 'Site timed out' }),
      makeVerdictEntity(12, claim2, { status: 'untestable', evidence: 'Login wall' }),
      makeVerdictEntity(11, claim1, { status: 'verified', evidence: 'Swap worked' }),
    ];
    const service = createService(verdicts);

    const result = await service.findBestVerdicts('SomeAddress');

    expect(result).toHaveLength(2);
    const swapVerdict = result.find((v) => v.claim === 'Token swap');
    const stakingVerdict = result.find((v) => v.claim === 'Staking rewards');

    // claim1: verified from old run wins over inconclusive
    expect(swapVerdict?.status).toBe('verified');
    expect(swapVerdict?.evidence).toBe('Swap worked');

    // claim2: no verified exists, so latest (larp) wins
    expect(stakingVerdict?.status).toBe('larp');
    expect(stakingVerdict?.evidence).toBe('No staking page');
  });

  test('larp does not take priority over a later inconclusive (only verified is sticky)', async () => {
    // Run 2 (latest): claim1=inconclusive
    // Run 1 (older):  claim1=larp
    // larp is NOT sticky — latest run's verdict should win
    const verdicts = [
      makeVerdictEntity(20, claim1, { status: 'inconclusive', evidence: 'Flaky result' }),
      makeVerdictEntity(10, claim1, { status: 'larp', evidence: 'Feature missing' }),
    ];
    const service = createService(verdicts);

    const result = await service.findBestVerdicts('SomeAddress');

    expect(result).toHaveLength(1);
    expect(result[0].status).toBe('inconclusive');
  });
});
