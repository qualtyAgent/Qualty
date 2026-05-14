import { ClaimRepository } from '../../src/claim/claim.repository';
import { ClaimVerdictRepository } from '../../src/claim/claim-verdict.repository';
import { MonitorPersistenceService } from '../../src/monitor-infrastructure';
import { TokenRepository } from '../../src/token/token.repository';
import { VerificationRepository } from '../../src/verification/verification.repository';
import { ClaimService } from '../../src/claim/claim.service';
import { QueueTimeEstimatorService } from '../../src/queue/queue-time-estimator.service';
import { QueueService } from '../../src/queue/queue.service';
import { TokenMetadataService } from '../../src/token/token-metadata.service';
import { TokenService } from '../../src/token/token.service';
import { VerificationService } from '../../src/verification/verification.service';
import { LlmService } from '../../src/llm';
import { TwitterAgentService, SocialDataService } from '../../src/twitter-agent';
import { CrawlService } from '../../src/sprinter/crawl.service';
import { SprintRepository } from '../../src/sprinter/sprint.repository';
import { SprinterService } from '../../src/sprinter/sprinter.service';
import { ValkeyService } from '../../src/infrastructure/valkey/valkey.service';
import { DiscordWebhookService } from '../../src/discord';
import type { EmailSession, EmailToolContext } from '../../src/services/browser-agent/email';
import type { ClaimRow, ClaimVerdictWithClaim } from '../../src/claim/claim.converters';
import type { TokenRow } from '../../src/token/token.converters';
import type { VerificationWithVerdicts } from '../../src/verification/verification.converters';
import { ClaimLane, ClaimPlatform } from '../../src/types/claim';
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
  extractionStatus: null,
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
    {
      claim: 'Token swap',
      passCondition: 'Pass if swap returns a quote',
      platform: ClaimPlatform.Web,
      lanes: ['ui'] as ClaimLane[],
    },
    {
      claim: 'Staking rewards',
      passCondition: 'Pass if staking APY is displayed',
      platform: ClaimPlatform.Web,
      lanes: ['ui'] as ClaimLane[],
    },
  ],
  tweetsUsed: ['tweet1', 'tweet2'],
  cost: { socialData: 0.01, llm: 0.02, total: 0.03 },
  ...overrides,
});

/** Builds a single ClaimVerdict with sensible defaults. */
export const mockClaimVerdict = (overrides: Partial<ClaimVerdict> = {}): ClaimVerdict => ({
  claim: 'Token swap',
  status: 'verified',
  evidence: 'Swap worked',
  reasonCode: 'REAL_OUTPUT_OBSERVED',
  confidence: 0.85,
  ...overrides,
});

/** Builds a VerificationResult with sensible defaults. */
export const mockVerificationResult = (overrides: Partial<VerificationResult> = {}): VerificationResult => ({
  verdicts: [
    {
      claim: 'Token swap',
      status: 'verified',
      evidence: 'Swap worked',
      reasonCode: 'REAL_OUTPUT_OBSERVED',
      confidence: 0.85,
    },
    {
      claim: 'Staking rewards',
      status: 'larp',
      evidence: 'No staking page found',
      reasonCode: 'NEGATIVE_PROOF',
      confidence: 0.75,
    },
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
// PumpPortal payload factories — build raw WebSocket payloads.
// ====================================================================

/** Builds a raw new-token event payload as PumpPortal would send it. */
export const mockPumpPortalTokenPayload = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  mint: 'Mint1',
  uri: 'ipfs://QmTokenMetadata',
  name: 'TestToken',
  symbol: 'TST',
  marketCapSol: 12.5,
  ...overrides,
});

/** Builds a raw trade event payload as PumpPortal would send it. */
export const mockPumpPortalTradePayload = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  mint: 'Mint1',
  txType: 'buy',
  solAmount: 0.5,
  ...overrides,
});

// ====================================================================
// Row factories — build plain Drizzle row objects for testing.
// ====================================================================

/**
 * Builds a plain TokenRow (Drizzle select type) with all columns populated.
 * Use this for testing services/converters that work with Drizzle row objects.
 */
export const mockTokenRow = (overrides: Partial<TokenRow> = {}): TokenRow => ({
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
  isFromMonitor: false,
  extractionStatus: null,
  createdAt: new Date('2025-01-01'),
  updatedAt: new Date('2025-01-01'),
  ...overrides,
});

/**
 * Builds a plain VerificationWithVerdicts (Drizzle row + claim verdicts relation).
 *
 * - `allVerified: true`  → creates verdict rows for default claims + sets verificationMetadata
 * - `allVerified: false` → empty claimVerdicts array, verificationMetadata is null
 * - Pass `claimVerdicts` directly to override
 * - Pass `metadata` to set custom verificationMetadata
 */
export const mockVerificationWithVerdicts = (
  opts: {
    id?: number;
    claimVerdicts?: ClaimVerdictWithClaim[];
    allVerified?: boolean;
    metadata?: VerificationResult['metadata'] | null;
    jobId?: string;
    failedAt?: Date | null;
    tokenAddress?: string;
  } = {},
): VerificationWithVerdicts => {
  let claimVerdicts: ClaimVerdictWithClaim[];

  if (opts.claimVerdicts) {
    claimVerdicts = opts.claimVerdicts;
  } else if (opts.allVerified) {
    const claim1: ClaimRow = {
      id: 1,
      position: 0,
      claim: 'Token swap',
      passCondition: 'Pass if swap returns a quote',
      platform: 'web',
      lanes: ['ui'],
      tokenAddress: opts.tokenAddress ?? 'So1anaAddr3ss',
      createdAt: new Date('2025-01-01'),
      updatedAt: new Date('2025-01-01'),
    } as ClaimRow;

    const claim2: ClaimRow = {
      id: 2,
      position: 1,
      claim: 'Staking rewards',
      passCondition: 'Pass if staking APY is displayed',
      platform: 'web',
      lanes: ['ui'],
      tokenAddress: opts.tokenAddress ?? 'So1anaAddr3ss',
      createdAt: new Date('2025-01-01'),
      updatedAt: new Date('2025-01-01'),
    } as ClaimRow;

    claimVerdicts = [
      {
        id: 101,
        status: 'verified',
        evidence: 'Swap worked',
        reasonCode: 'REAL_OUTPUT_OBSERVED',
        confidence: 0.85,
        claimId: 1,
        verificationId: opts.id ?? 1,
        claim: claim1,
        createdAt: new Date('2025-01-01'),
        updatedAt: new Date('2025-01-01'),
      } as ClaimVerdictWithClaim,
      {
        id: 102,
        status: 'larp',
        evidence: 'No staking page found',
        reasonCode: 'REAL_OUTPUT_OBSERVED',
        confidence: 0.85,
        claimId: 2,
        verificationId: opts.id ?? 1,
        claim: claim2,
        createdAt: new Date('2025-01-01'),
        updatedAt: new Date('2025-01-01'),
      } as ClaimVerdictWithClaim,
    ];
  } else {
    claimVerdicts = [];
  }

  return {
    id: opts.id ?? 1,
    claimVerdicts,
    verificationMetadata: opts.metadata ?? (opts.allVerified ? mockVerificationResult().metadata : null),
    jobId: opts.jobId ?? 'job-mock-default',
    failedAt: opts.failedAt ?? null,
    tokenAddress: opts.tokenAddress ?? 'So1anaAddr3ss',
    tweetsUsed: null,
    cost: null,
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
  };
};

// ====================================================================
// Service mock factories — jest.fn() stubs for DI dependencies.
// Use these when constructing services manually in tests instead of
// duplicating mock constructors in each test file.
// ====================================================================

/** Stub for TokenService — all methods are jest.fn() with no default implementation. */
export const createMockTokenService = () =>
  ({
    findCached: jest.fn<Promise<Token | null>, [string]>(),
    save: jest.fn<Promise<void>, [Token]>(),
    getTwitterProfile: jest.fn<Promise<TwitterProfile | null>, [string]>(),
    updateTwitterProfile: jest.fn<Promise<void>, [string, TwitterProfile]>(),
    updateExtractionStatus: jest.fn<Promise<void>, [string, string]>(),
  }) as unknown as jest.Mocked<TokenService>;

/** Stub for VerificationService — all methods are jest.fn() with no default implementation. */
export const createMockVerificationService = () =>
  ({
    findLatest: jest.fn<Promise<VerificationWithVerdicts | null>, [string]>(),
    findLatestNonFailed: jest.fn<Promise<VerificationWithVerdicts | null>, [string]>(),
    getVerifiedVerdicts: jest.fn().mockResolvedValue(null),
    createRun: jest.fn(),
    deleteRun: jest.fn<Promise<void>, [number]>(),
    markFailed: jest.fn<Promise<void>, [number]>(),
    saveResults: jest.fn<Promise<void>, [number, string, unknown]>(),
    verify: jest.fn(),
  }) as unknown as jest.Mocked<VerificationService>;

/** Stub for TokenMetadataService — all methods are jest.fn() with no default implementation. */
export const createMockTokenMetadataService = () =>
  ({
    fetchToken: jest.fn<Promise<Token | null>, [string]>(),
  }) as unknown as jest.Mocked<TokenMetadataService>;

/**
 * Stub for ClaimService — findByToken and findBestVerdicts default to empty arrays.
 * enrichWithBestVerdicts defaults to returning verdicts unchanged (non-sticky behavior).
 */
export const createMockClaimService = () =>
  ({
    saveForToken: jest.fn<Promise<void>, [string, unknown[]]>(),
    saveVerdicts: jest.fn<Promise<void>, [number, string, unknown[]]>(),
    findByToken: jest.fn().mockResolvedValue([]),
    findBestVerdicts: jest.fn().mockResolvedValue([]),
    enrichWithBestVerdicts: jest.fn().mockImplementation((verdicts) => Promise.resolve(verdicts)),
  }) as unknown as jest.Mocked<ClaimService>;

/** Stub for QueueService — enqueueVerification defaults to a fake job result. */
export const createMockQueueService = () =>
  ({
    enqueueVerification: jest.fn().mockResolvedValue({ jobId: 'job-uuid-123', created: true }),
  }) as unknown as jest.Mocked<QueueService>;

// ====================================================================
// Repository mock factories — jest.fn() stubs for repository dependencies.
// Use these when constructing services manually in tests.
// ====================================================================

/** Stub for TokenRepository — all methods are jest.fn() with no default. */
export const createMockTokenRepository = () =>
  ({
    findByAddress: jest.fn(),
    saveToken: jest.fn(),
    saveMonitoredToken: jest.fn(),
    updateTwitterProfile: jest.fn(),
    updateExtractionStatus: jest.fn(),
  }) as unknown as jest.Mocked<TokenRepository>;

/** Stub for VerificationRepository — all methods are jest.fn() with no default. */
export const createMockVerificationRepository = () =>
  ({
    findLatestByAddress: jest.fn(),
    findLatestNonFailed: jest.fn(),
    createForToken: jest.fn(),
    deleteById: jest.fn(),
    markFailed: jest.fn(),
    saveVerificationMetadata: jest.fn(),
  }) as unknown as jest.Mocked<VerificationRepository>;

/** Stub for ClaimRepository — all methods are jest.fn() with no default. */
export const createMockClaimRepository = () =>
  ({
    findByTokenAddress: jest.fn().mockResolvedValue([]),
    saveClaimsForToken: jest.fn(),
  }) as unknown as jest.Mocked<ClaimRepository>;

/** Stub for ClaimVerdictRepository — all methods are jest.fn() with no default. */
export const createMockClaimVerdictRepository = () =>
  ({
    findAllForToken: jest.fn().mockResolvedValue([]),
    saveVerdicts: jest.fn(),
  }) as unknown as jest.Mocked<ClaimVerdictRepository>;

/** Stub for QueueTimeEstimatorService — all methods return 0 by default. */
export const createMockQueueTimeEstimatorService = () =>
  ({
    estimateRemainingForActiveJob: jest.fn().mockReturnValue(0),
    estimateWaitByPosition: jest.fn().mockReturnValue(0),
    estimateWaitForNewJob: jest.fn().mockReturnValue(0),
  }) as unknown as jest.Mocked<QueueTimeEstimatorService>;

/** Stub for TwitterAgentService — all methods are jest.fn() with no default. */
export const createMockTwitterAgentService = () =>
  ({
    analyze: jest.fn(),
  }) as unknown as jest.Mocked<TwitterAgentService>;

/**
 * Stub for SocialDataService — profile and tweet fetching.
 * All methods are jest.fn() with no default implementation so each
 * test can configure the exact return values it needs.
 */
export const createMockSocialDataService = () =>
  ({
    fetchProfile: jest.fn(),
    fetchAllTweets: jest.fn(),
  }) as unknown as jest.Mocked<SocialDataService>;

/**
 * Stub for LlmService — structured LLM calls.
 * Cost is included in the callStructured result (no separate computeCost).
 */
export const createMockLlmService = () =>
  ({
    callStructured: jest.fn(),
  }) as unknown as jest.Mocked<LlmService>;

/** Stub for CrawlService — website scanning. */
export const createMockCrawlService = () =>
  ({
    scan: jest.fn(),
  }) as unknown as jest.Mocked<CrawlService>;

/** Stub for SprintRepository — cached sprint result lookups and saves. */
export const createMockSprintRepository = () =>
  ({
    findLatestByAddress: jest.fn(),
    create: jest.fn(),
  }) as unknown as jest.Mocked<SprintRepository>;

/** Stub for SprinterService — cached sprint lookups. */
export const createMockSprinterService = () =>
  ({
    getStatus: jest.fn(),
    findCached: jest.fn().mockResolvedValue(null),
    run: jest.fn().mockResolvedValue(undefined),
  }) as unknown as jest.Mocked<SprinterService>;

/**
 * Stub for ValkeyService, in-memory key-value operations.
 * `exists` defaults to false (no key present); `setNx` defaults to true
 * (key didn't exist and was set, i.e. the "winning" branch).
 */
export const createMockValkeyService = () =>
  ({
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue(undefined),
    del: jest.fn().mockResolvedValue(undefined),
    exists: jest.fn().mockResolvedValue(false),
    setNx: jest.fn().mockResolvedValue(true),
    publish: jest.fn().mockResolvedValue(undefined),
  }) as unknown as jest.Mocked<ValkeyService>;

/** Stub for MonitorPersistenceService — only updateStatus is exercised by callers we mock today. */
export const createMockMonitorPersistenceService = () =>
  ({
    updateStatus: jest.fn().mockResolvedValue(false),
  }) as unknown as jest.Mocked<MonitorPersistenceService>;

// ====================================================================
// Email session factories
// ====================================================================

/** Stub for DiscordWebhookService — fire-and-forget notification. */
export const createMockDiscordWebhookService = () =>
  ({
    sendVerificationNotification: jest.fn().mockResolvedValue(undefined),
    sendServiceAlert: jest.fn().mockResolvedValue(undefined),
  }) as unknown as jest.Mocked<DiscordWebhookService>;

/** Build a mock EmailSession with sensible defaults. */
export const mockEmailSession = (overrides: Partial<EmailSession> = {}): EmailSession => ({
  inboxId: 'inbox-test-123',
  emailAddress: 'qualty-abc12345@agentmail.to',
  password: 'QualtyTest_2024!',
  ...overrides,
});

/** Build a mock EmailToolContext. Pass `null` to simulate email not configured. */
export const mockEmailToolContext = (session: EmailSession | null = mockEmailSession()): EmailToolContext => ({
  session,
});
