import { toClaimVerdict, type ClaimRow, type ClaimVerdictWithClaim } from '../../src/claim/claim.converters';
import { toToken, toTwitterProfile } from '../../src/token/token.converters';
import { allClaimsVerified, toVerificationResult } from '../../src/verification/verification.converters';
import { mockTokenRow, mockVerificationWithVerdicts } from '../mocks/factories';

// ====================================================================
// toToken()
// ====================================================================

describe('toToken()', () => {
  test('maps all fields correctly', () => {
    const row = mockTokenRow();
    const token = toToken(row);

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
      extractionStatus: null,
    });
  });

  test('maps nullable columns to undefined', () => {
    const row = mockTokenRow({
      image: null,
      dexUrl: null,
      website: null,
      twitterUrl: null,
      telegram: null,
    });
    const token = toToken(row);

    expect(token.image).toBeUndefined();
    expect(token.dexUrl).toBeUndefined();
    expect(token.website).toBeUndefined();
    expect(token.twitter).toBeUndefined();
    expect(token.telegram).toBeUndefined();
  });

  test('maps websites: null to empty array', () => {
    const row = mockTokenRow({ websites: null });
    const token = toToken(row);

    expect(token.websites).toEqual([]);
  });

  test('maps twitterUrl to twitter field', () => {
    const row = mockTokenRow({ twitterUrl: 'https://x.com/custom' });
    const token = toToken(row);

    expect(token.twitter).toBe('https://x.com/custom');
  });
});

// ====================================================================
// toTwitterProfile()
// ====================================================================

describe('toTwitterProfile()', () => {
  test('returns profile when twitterHandle is set', () => {
    const row = mockTokenRow();
    const profile = toTwitterProfile(row);

    expect(profile).toEqual({
      handle: 'testtoken',
      bio: 'A test token bio',
      followers: 5000,
    });
  });

  test('returns null when twitterHandle is missing', () => {
    const row = mockTokenRow({ twitterHandle: null });
    const profile = toTwitterProfile(row);

    expect(profile).toBeNull();
  });

  test('maps nullable bio and followers to undefined', () => {
    const row = mockTokenRow({ twitterBio: null, twitterFollowers: null });
    const profile = toTwitterProfile(row)!;

    expect(profile.bio).toBeUndefined();
    expect(profile.followers).toBeUndefined();
  });
});

// ====================================================================
// toClaimVerdict()
// ====================================================================

describe('toClaimVerdict()', () => {
  const makeClaimRow = (claim: string): ClaimRow =>
    ({
      id: 1,
      position: 0,
      claim,
      passCondition: 'Condition',
      platform: 'web',
      lanes: ['ui'],
      tokenAddress: 'addr',
      createdAt: new Date(),
      updatedAt: new Date(),
    }) as ClaimRow;

  test('converts verdict row to plain ClaimVerdict', () => {
    const row: ClaimVerdictWithClaim = {
      id: 1,
      status: 'verified',
      evidence: 'Swap returned a quote for SOL→USDC',
      reasonCode: 'REAL_OUTPUT_OBSERVED',
      confidence: 0.95,
      claimId: 1,
      verificationId: 1,
      claim: makeClaimRow('Token swap'),
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    expect(toClaimVerdict(row)).toEqual({
      claim: 'Token swap',
      status: 'verified',
      evidence: 'Swap returned a quote for SOL→USDC',
      reasonCode: 'REAL_OUTPUT_OBSERVED',
      confidence: 0.95,
    });
  });

  test('returns null when claim relation is not loaded', () => {
    const row = {
      id: 1,
      status: 'verified',
      evidence: 'Test',
      reasonCode: 'REAL_OUTPUT_OBSERVED',
      confidence: 0.85,
      claimId: 1,
      verificationId: 1,
      claim: undefined,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as unknown as ClaimVerdictWithClaim;

    expect(toClaimVerdict(row)).toBeNull();
  });
});

// ====================================================================
// allClaimsVerified()
// ====================================================================

describe('allClaimsVerified()', () => {
  test('returns true when all claim verdicts have a status', () => {
    const row = mockVerificationWithVerdicts({ allVerified: true });

    expect(allClaimsVerified(row)).toBe(true);
  });

  test('returns false when claimVerdicts array is empty', () => {
    const row = mockVerificationWithVerdicts({ allVerified: false });

    expect(allClaimsVerified(row)).toBe(false);
  });
});

// ====================================================================
// toVerificationResult()
// ====================================================================

describe('toVerificationResult()', () => {
  test('returns null when verificationMetadata is missing', () => {
    const row = mockVerificationWithVerdicts({ metadata: null });

    expect(toVerificationResult(row)).toBeNull();
  });

  test('reconstructs VerificationResult from metadata + claim verdicts', () => {
    const metadata = { stepsUsed: 10, totalTimeMs: 5000, runId: 'run-abc', apiCost: 0.05, llmCalls: 8 };
    const row = mockVerificationWithVerdicts({ allVerified: true, metadata });

    const result = toVerificationResult(row)!;

    expect(result.metadata).toEqual(metadata);
    expect(result.verdicts).toHaveLength(2);
    expect(result.verdicts[0].claim).toBe('Token swap');
    expect(result.verdicts[1].claim).toBe('Staking rewards');
  });
});
