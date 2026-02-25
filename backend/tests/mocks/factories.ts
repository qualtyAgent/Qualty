import { ClaimEntity } from '../../src/infrastructure/persistence/entities/claim.entity';
import { ClaimVerdictEntity } from '../../src/infrastructure/persistence/entities/claim-verdict.entity';
import { TokenEntity } from '../../src/infrastructure/persistence/entities/token.entity';
import { VerificationEntity } from '../../src/infrastructure/persistence/entities/verification.entity';
import { Token } from '../../src/types/token';
import { TwitterProfile } from '../../src/types/twitter';
import { ClaimVerdict, VerificationResult } from '../../src/types/verification';

// ====================================================================
// Plain type factories — build plain interface objects with defaults.
// Use these when testing services that work with plain types (Token,
// TwitterProfile, VerificationResult, etc.).
// ====================================================================

/** Builds a Token with sensible defaults. Override any field via the argument. */
export const mockToken = (overrides: Partial<Token> = {}): Token => ({
  address: 'So1anaAddr3ss',
  name: 'TestToken',
  symbol: 'TEST',
  marketCap: 100000,
  liquidity: 50000,
  websites: [],
  website: 'https://testtoken.com',
  twitter: 'https://x.com/testtoken',
  ...overrides,
});

/** Builds a TwitterProfile with sensible defaults. */
export const mockTwitterProfile = (overrides: Partial<TwitterProfile> = {}): TwitterProfile => ({
  handle: 'testtoken',
  bio: 'Test token bio',
  followers: 5000,
  ...overrides,
});

/** Builds a TwitterAnalysisResult-shaped object with sensible defaults. */
export const mockTwitterResult = (overrides: Record<string, unknown> = {}) => ({
  profile: mockTwitterProfile(),
  claims: [
    { claim: 'Token swap', passCondition: 'Pass if swap returns a quote' },
    { claim: 'Staking rewards', passCondition: 'Pass if staking APY is displayed' },
  ],
  tweetsUsed: ['tweet1', 'tweet2'],
  cost: { socialData: 0.01, llm: 0.02, total: 0.03 },
  ...overrides,
});

/** Builds a VerificationResult with sensible defaults. */
export const mockVerificationResult = (overrides: Partial<VerificationResult> = {}): VerificationResult => ({
  verdicts: [
    { claim: 'Token swap', status: 'verified', evidence: 'Swap worked' },
    { claim: 'Staking rewards', status: 'larp', evidence: 'No staking page found' },
  ],
  metadata: {
    stepsUsed: 12,
    totalTimeMs: 8000,
    runId: 'run-test-123',
    apiCost: 0.05,
    llmCalls: 10,
  },
  ...overrides,
});

// ====================================================================
// Entity factories — build real TypeORM entity instances.
// Use these when testing entity methods (toClaimVerdict, etc.)
// or when a service expects entity instances (e.g. VerificationEntity
// with its allClaimsVerified getter).
// ====================================================================

/**
 * Builds a TokenEntity with all columns populated.
 * Uses Object.assign because TokenEntity doesn't have a constructor
 * for all fields — TypeORM hydrates them via decorators.
 */
export const mockTokenEntity = (overrides: Partial<TokenEntity> = {}): TokenEntity =>
  Object.assign(new TokenEntity(), {
    address: 'So1anaAddr3ss',
    symbol: 'TEST',
    name: 'TestToken',
    image: 'https://img.dexscreener.com/test.png',
    marketCap: 100000,
    liquidity: 50000,
    dexUrl: 'https://dexscreener.com/solana/test',
    telegram: 'https://t.me/testtoken',
    websites: [{ url: 'https://testtoken.com', label: 'Website' }],
    website: 'https://testtoken.com',
    twitterUrl: 'https://x.com/testtoken',
    twitterHandle: 'testtoken',
    twitterBio: 'A test token bio',
    twitterFollowers: 5000,
    ...overrides,
  });

/**
 * Builds a ClaimVerdictEntity with a linked ClaimEntity.
 * The claim relation is set so `toClaimVerdict()` can access claim text.
 */
export const mockClaimVerdictEntity = (
  claimEntity: ClaimEntity,
  verdict: Partial<ClaimVerdict> = {},
): ClaimVerdictEntity =>
  Object.assign(new ClaimVerdictEntity(), {
    id: Math.floor(Math.random() * 10000),
    status: verdict.status ?? 'verified',
    evidence: verdict.evidence ?? null,
    reasonCode: verdict.reasonCode ?? null,
    confidence: verdict.confidence ?? null,
    claim: claimEntity,
  });

/**
 * Builds a VerificationEntity with claim verdicts.
 * Uses real ClaimVerdictEntity instances so the allClaimsVerified getter
 * and toVerificationResult() method work correctly.
 *
 * - `allVerified: true`  → creates verdicts for default claims + sets verificationMetadata
 * - `allVerified: false` → empty claimVerdicts array, verificationMetadata is null
 * - Pass `claimVerdicts` directly to override
 * - Pass `metadata` to set custom verificationMetadata
 */
export const mockVerificationEntity = (
  opts: {
    id?: number;
    claimVerdicts?: ClaimVerdictEntity[];
    allVerified?: boolean;
    metadata?: VerificationResult['metadata'] | null;
    jobId?: string | null;
  } = {},
): VerificationEntity => {
  // Build default claim verdicts when allVerified is true and no custom verdicts provided
  let claimVerdicts: ClaimVerdictEntity[];

  if (opts.claimVerdicts) {
    claimVerdicts = opts.claimVerdicts;
  } else if (opts.allVerified) {
    // Create ClaimEntity rows first, then wrap them in ClaimVerdictEntity rows
    const claim1 = new ClaimEntity(0, 'Token swap', 'Pass if swap returns a quote');
    const claim2 = new ClaimEntity(1, 'Staking rewards', 'Pass if staking APY is displayed');

    claimVerdicts = [
      mockClaimVerdictEntity(claim1, { status: 'verified', evidence: 'Swap worked' }),
      mockClaimVerdictEntity(claim2, { status: 'larp', evidence: 'No staking page found' }),
    ];
  } else {
    claimVerdicts = [];
  }

  return Object.assign(new VerificationEntity(), {
    id: opts.id ?? 1,
    claimVerdicts,
    verificationMetadata: opts.metadata ?? (opts.allVerified ? mockVerificationResult().metadata : null),
    jobId: opts.jobId ?? null,
  });
};
