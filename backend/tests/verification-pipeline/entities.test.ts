import { ClaimEntity } from '../../src/infrastructure/persistence/entities/claim.entity';
import { ClaimVerdictEntity } from '../../src/infrastructure/persistence/entities/claim-verdict.entity';
import { mockClaimVerdictEntity, mockTokenEntity, mockVerificationEntity } from '../mocks/factories';

// ====================================================================
// TokenEntity.toToken()
// ====================================================================

describe('TokenEntity.toToken()', () => {
  test('maps all fields correctly', () => {
    const entity = mockTokenEntity();
    const token = entity.toToken();

    expect(token).toEqual({
      address: 'So1anaAddr3ss',
      name: 'TestToken',
      symbol: 'TEST',
      image: 'https://img.dexscreener.com/test.png',
      marketCap: 100000,
      liquidity: 50000,
      dexUrl: 'https://dexscreener.com/solana/test',
      website: 'https://testtoken.com',
      websites: [{ url: 'https://testtoken.com', label: 'Website' }],
      twitter: 'https://x.com/testtoken',
      telegram: 'https://t.me/testtoken',
    });
  });

  test('maps nullable columns to undefined', () => {
    const entity = mockTokenEntity({
      image: null,
      dexUrl: null,
      website: null,
      twitterUrl: null,
      telegram: null,
    });
    const token = entity.toToken();

    expect(token.image).toBeUndefined();
    expect(token.dexUrl).toBeUndefined();
    expect(token.website).toBeUndefined();
    expect(token.twitter).toBeUndefined();
    expect(token.telegram).toBeUndefined();
  });

  test('maps websites: null to empty array', () => {
    const entity = mockTokenEntity({ websites: null });
    const token = entity.toToken();

    expect(token.websites).toEqual([]);
  });

  test('maps twitterUrl to twitter field', () => {
    const entity = mockTokenEntity({ twitterUrl: 'https://x.com/custom' });
    const token = entity.toToken();

    expect(token.twitter).toBe('https://x.com/custom');
  });
});

// ====================================================================
// TokenEntity.toTwitterProfile()
// ====================================================================

describe('TokenEntity.toTwitterProfile()', () => {
  test('returns profile when twitterHandle is set', () => {
    const entity = mockTokenEntity();
    const profile = entity.toTwitterProfile();

    expect(profile).toEqual({
      handle: 'testtoken',
      bio: 'A test token bio',
      followers: 5000,
    });
  });

  test('returns null when twitterHandle is missing', () => {
    const entity = mockTokenEntity({ twitterHandle: null });
    const profile = entity.toTwitterProfile();

    expect(profile).toBeNull();
  });

  test('maps nullable bio and followers to undefined', () => {
    const entity = mockTokenEntity({
      twitterBio: null,
      twitterFollowers: null,
    });
    const profile = entity.toTwitterProfile()!;

    expect(profile.bio).toBeUndefined();
    expect(profile.followers).toBeUndefined();
  });
});

// ====================================================================
// ClaimEntity constructor
// ====================================================================

describe('ClaimEntity constructor', () => {
  test('sets position, claim, and passCondition', () => {
    const entity = new ClaimEntity(0, 'Token swap', 'Pass if swap returns a quote');

    expect(entity.position).toBe(0);
    expect(entity.claim).toBe('Token swap');
    expect(entity.passCondition).toBe('Pass if swap returns a quote');
  });

  test('works with no arguments (TypeORM hydration)', () => {
    const entity = new ClaimEntity();

    // Fields are undefined because TypeORM sets them via decorators during hydration
    expect(entity.position).toBeUndefined();
    expect(entity.claim).toBeUndefined();
    expect(entity.passCondition).toBeUndefined();
  });
});

// ====================================================================
// ClaimVerdictEntity.toClaimVerdict()
// ====================================================================

describe('ClaimVerdictEntity.toClaimVerdict()', () => {
  test('converts verdict entity to plain ClaimVerdict', () => {
    const claim = new ClaimEntity(0, 'Token swap', 'Pass if swap returns a quote');
    const verdict = mockClaimVerdictEntity(claim, {
      status: 'verified',
      evidence: 'Swap returned a quote for SOL→USDC',
      reasonCode: 'REAL_OUTPUT_OBSERVED',
      confidence: 0.95,
    });

    expect(verdict.toClaimVerdict()).toEqual({
      claim: 'Token swap',
      status: 'verified',
      evidence: 'Swap returned a quote for SOL→USDC',
      reasonCode: 'REAL_OUTPUT_OBSERVED',
      confidence: 0.95,
    });
  });

  test('maps nullable evidence, reasonCode, confidence to undefined', () => {
    const claim = new ClaimEntity(0, 'Token swap', 'Pass if swap returns a quote');
    const verdict = mockClaimVerdictEntity(claim, { status: 'larp' });
    // Factory defaults nullable fields to null
    verdict.evidence = null;
    verdict.reasonCode = null;
    verdict.confidence = null;

    const result = verdict.toClaimVerdict()!;

    expect(result.evidence).toBeUndefined();
    expect(result.reasonCode).toBeUndefined();
    expect(result.confidence).toBeUndefined();
  });

  test('pulls claim text from the related ClaimEntity', () => {
    const claim = new ClaimEntity(3, 'Staking rewards', 'Pass if staking APY is displayed');
    const verdict = mockClaimVerdictEntity(claim, { status: 'verified' });

    // The verdict's `claim` field in the output comes from the ClaimEntity relation
    expect(verdict.toClaimVerdict()!.claim).toBe('Staking rewards');
  });

  test('returns null when claim relation is not loaded', () => {
    // Simulate an entity where the claim relation wasn't eagerly loaded.
    // Use a type cast because TypeORM hydrates entities with undefined relations,
    // but the TypeScript type requires ClaimEntity.
    const verdict = new ClaimVerdictEntity();
    (verdict as any).status = 'verified';

    expect(verdict.toClaimVerdict()).toBeNull();
  });
});

// ====================================================================
// ClaimVerdictEntity constructor
// ====================================================================

describe('ClaimVerdictEntity constructor', () => {
  test('sets all fields from verdict + claimEntity + verificationId', () => {
    const claim = new ClaimEntity(0, 'Token swap', 'Pass if swap works');
    const verdict = { claim: 'Token swap', status: 'verified' as const, evidence: 'It worked', confidence: 0.9 };

    const entity = new ClaimVerdictEntity(verdict, claim, 42);

    expect(entity.status).toBe('verified');
    expect(entity.evidence).toBe('It worked');
    expect(entity.confidence).toBe(0.9);
    expect(entity.claim).toBe(claim);
    expect(entity.verification.id).toBe(42);
  });

  test('maps undefined verdict fields to null', () => {
    const claim = new ClaimEntity(0, 'Test', 'Condition');
    const verdict = { claim: 'Test', status: 'larp' as const };

    const entity = new ClaimVerdictEntity(verdict, claim, 1);

    expect(entity.evidence).toBeNull();
    expect(entity.reasonCode).toBeNull();
    expect(entity.confidence).toBeNull();
  });

  test('returns early when any argument is missing', () => {
    // TypeORM calls new ClaimVerdictEntity() with no args during hydration
    const entity = new ClaimVerdictEntity();
    expect(entity.status).toBeUndefined();
  });
});

// ====================================================================
// VerificationEntity.allClaimsVerified
// ====================================================================

describe('VerificationEntity.allClaimsVerified', () => {
  test('returns true when all claim verdicts have a status', () => {
    const entity = mockVerificationEntity({ allVerified: true });

    expect(entity.allClaimsVerified).toBe(true);
  });

  test('returns false when any verdict has no status', () => {
    const claim1 = new ClaimEntity(0, 'Claim A', 'Condition A');
    const claim2 = new ClaimEntity(1, 'Claim B', 'Condition B');

    const verdict1 = mockClaimVerdictEntity(claim1, { status: 'verified' });
    // Simulate a verdict that hasn't been filled in yet
    const verdict2 = Object.assign(new ClaimVerdictEntity(), { claim: claim2, status: undefined });

    const entity = mockVerificationEntity({ claimVerdicts: [verdict1, verdict2] });

    expect(entity.allClaimsVerified).toBe(false);
  });

  test('returns false when claimVerdicts array is empty', () => {
    const entity = mockVerificationEntity({ allVerified: false });

    expect(entity.allClaimsVerified).toBe(false);
  });
});

// ====================================================================
// VerificationEntity.toVerificationResult()
// ====================================================================

describe('VerificationEntity.toVerificationResult()', () => {
  test('returns null when verificationMetadata is missing', () => {
    const entity = mockVerificationEntity({ metadata: null });

    expect(entity.toVerificationResult()).toBeNull();
  });

  test('reconstructs VerificationResult from metadata + claim verdicts', () => {
    const claim1 = new ClaimEntity(0, 'Claim A', 'Condition A');
    const claim2 = new ClaimEntity(1, 'Claim B', 'Condition B');

    const verdict1 = mockClaimVerdictEntity(claim1, {
      status: 'verified',
      evidence: 'Saw it work',
      reasonCode: 'REAL_OUTPUT_OBSERVED',
      confidence: 0.9,
    });

    const verdict2 = mockClaimVerdictEntity(claim2, {
      status: 'larp',
      evidence: 'Feature missing',
      reasonCode: 'NEGATIVE_PROOF',
      confidence: 0.85,
    });

    const metadata = { stepsUsed: 10, totalTimeMs: 5000, runId: 'run-abc', apiCost: 0.05, llmCalls: 8 };

    const entity = mockVerificationEntity({
      metadata,
      claimVerdicts: [verdict1, verdict2],
    });

    const result = entity.toVerificationResult()!;

    expect(result.metadata).toEqual(metadata);
    expect(result.verdicts).toHaveLength(2);
    expect(result.verdicts[0]).toEqual({
      claim: 'Claim A',
      status: 'verified',
      evidence: 'Saw it work',
      reasonCode: 'REAL_OUTPUT_OBSERVED',
      confidence: 0.9,
    });
    expect(result.verdicts[1]).toEqual({
      claim: 'Claim B',
      status: 'larp',
      evidence: 'Feature missing',
      reasonCode: 'NEGATIVE_PROOF',
      confidence: 0.85,
    });
  });

  test('filters out null verdicts from claims with missing relations', () => {
    // Create a verdict entity with no claim relation (toClaimVerdict returns null).
    // Use a bare instance — the claim field remains undefined (not loaded).
    const brokenVerdict = new ClaimVerdictEntity();
    (brokenVerdict as any).status = 'verified';

    const goodClaim = new ClaimEntity(0, 'Good claim', 'Condition');
    const goodVerdict = mockClaimVerdictEntity(goodClaim, { status: 'verified', evidence: 'Works' });

    const metadata = { stepsUsed: 5, totalTimeMs: 3000, runId: 'run-filter', apiCost: 0.01, llmCalls: 3 };

    const entity = mockVerificationEntity({
      metadata,
      claimVerdicts: [brokenVerdict, goodVerdict],
    });

    const result = entity.toVerificationResult()!;

    // The broken verdict (null) should be filtered out
    expect(result.verdicts).toHaveLength(1);
    expect(result.verdicts[0].claim).toBe('Good claim');
  });
});
