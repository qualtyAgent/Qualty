import { ClaimEntity } from '../../src/infrastructure/persistence/entities/claim.entity';
import { mockTokenEntity, mockVerificationEntity } from '../mocks/factories';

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
// ClaimEntity.toClaimVerdict()
// ====================================================================

describe('ClaimEntity.toClaimVerdict()', () => {
  test('returns ClaimVerdict when status exists', () => {
    const entity = new ClaimEntity(0, 'Token swap', 'Pass if swap returns a quote');
    entity.status = 'verified';
    entity.evidence = 'Swap returned a quote for SOL→USDC';
    entity.reasonCode = 'REAL_OUTPUT_OBSERVED';
    entity.confidence = 0.95;

    expect(entity.toClaimVerdict()).toEqual({
      claim: 'Token swap',
      status: 'verified',
      evidence: 'Swap returned a quote for SOL→USDC',
      reasonCode: 'REAL_OUTPUT_OBSERVED',
      confidence: 0.95,
    });
  });

  test('returns null when status is missing', () => {
    const entity = new ClaimEntity(0, 'Token swap', 'Pass if swap returns a quote');
    // status is undefined by default (not yet verified)

    expect(entity.toClaimVerdict()).toBeNull();
  });

  test('returns null when status is explicitly null', () => {
    const entity = new ClaimEntity(0, 'Token swap', 'Pass if swap returns a quote');
    entity.status = null;

    expect(entity.toClaimVerdict()).toBeNull();
  });

  test('maps nullable evidence, reasonCode, confidence to undefined', () => {
    const entity = new ClaimEntity(0, 'Token swap', 'Pass if swap returns a quote');
    entity.status = 'larp';
    entity.evidence = null;
    entity.reasonCode = null;
    entity.confidence = null;

    const verdict = entity.toClaimVerdict()!;

    expect(verdict.evidence).toBeUndefined();
    expect(verdict.reasonCode).toBeUndefined();
    expect(verdict.confidence).toBeUndefined();
  });
});

// ====================================================================
// VerificationEntity.allClaimsVerified
// ====================================================================

describe('VerificationEntity.allClaimsVerified', () => {
  test('returns true when all claims have a status', () => {
    const claim1 = new ClaimEntity(0, 'Claim A', 'Condition A');
    claim1.status = 'verified';
    const claim2 = new ClaimEntity(1, 'Claim B', 'Condition B');
    claim2.status = 'larp';

    const entity = mockVerificationEntity({ claims: [claim1, claim2] });

    expect(entity.allClaimsVerified).toBe(true);
  });

  test('returns false when any claim has no status', () => {
    const claim1 = new ClaimEntity(0, 'Claim A', 'Condition A');
    claim1.status = 'verified';
    const claim2 = new ClaimEntity(1, 'Claim B', 'Condition B');
    // claim2.status is undefined — not yet verified

    const entity = mockVerificationEntity({ claims: [claim1, claim2] });

    expect(entity.allClaimsVerified).toBe(false);
  });

  test('returns false when claims array is empty', () => {
    const entity = mockVerificationEntity({ claims: [] });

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
    claim1.status = 'verified';
    claim1.evidence = 'Saw it work';
    claim1.reasonCode = 'REAL_OUTPUT_OBSERVED';
    claim1.confidence = 0.9;

    const claim2 = new ClaimEntity(1, 'Claim B', 'Condition B');
    claim2.status = 'larp';
    claim2.evidence = 'Feature missing';
    claim2.reasonCode = 'NEGATIVE_PROOF';
    claim2.confidence = 0.85;

    const metadata = { stepsUsed: 10, totalTimeMs: 5000, runId: 'run-abc', apiCost: 0.05, llmCalls: 8 };

    const entity = mockVerificationEntity({
      metadata,
      claims: [claim1, claim2],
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

  test('filters out claims without a status (not yet verified)', () => {
    const verified = new ClaimEntity(0, 'Verified claim', 'Condition');
    verified.status = 'verified';
    verified.evidence = 'Works';

    const unverified = new ClaimEntity(1, 'Pending claim', 'Condition');
    // unverified.status is undefined

    const metadata = { stepsUsed: 5, totalTimeMs: 2000, runId: 'run-xyz' };

    const entity = mockVerificationEntity({
      metadata,
      claims: [verified, unverified],
    });

    const result = entity.toVerificationResult()!;

    // Only the verified claim should appear in verdicts
    expect(result.verdicts).toHaveLength(1);
    expect(result.verdicts[0].claim).toBe('Verified claim');
  });
});
