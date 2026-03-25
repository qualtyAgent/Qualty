/**
 * Centralized mock factories for test data.
 *
 * Every test that needs a data object must use a factory — never inline raw object literals.
 * When a new field is added to a type, update the factory default here, and all tests
 * automatically pick it up. Factories compose: nested types call other factories internally.
 *
 * Usage: `mockToken()` for defaults, `mockToken({ symbol: "SCAM" })` to override specific fields.
 */
import type { ExtractedClaim } from "@/api/types/claim";
import type { QueueJobSummary } from "@/api/types/queue";
import type { SprintCheckResult, SprintResult } from "@/api/types/sprinter";
import type { Token } from "@/api/types/token";
import type { CostBreakdown, TwitterAnalysis, TwitterProfile } from "@/api/types/twitter";
import type { ClaimVerdict, VerificationMetadata, VerificationResult } from "@/api/types/verification";
import type {
  DomainCheckResult,
  VerificationPipelineResult,
  VerificationStatusResponse,
} from "@/api/types/verification-pipeline";
import type { MonitoredTokensPaginatedResponse } from "@/features/monitor/api";
import type { MonitorFeedToken, MonitorStatsPayload } from "@/features/monitor/types";

// ====================================================================
// Primitive / leaf types
// ====================================================================

export const mockToken = (overrides: Partial<Token> = {}): Token => ({
  address: "So1anaTestAddr3ss111111111111111111111111111",
  name: "TestToken",
  symbol: "TEST",
  marketCap: 100_000,
  liquidity: 50_000,
  websites: [],
  ...overrides,
});

export const mockDomainCheckResult = (overrides: Partial<DomainCheckResult> = {}): DomainCheckResult => ({
  passed: true,
  domainType: "custom",
  ...overrides,
});

export const mockSprintCheckResult = (overrides: Partial<SprintCheckResult> = {}): SprintCheckResult => ({
  type: "ca",
  status: "match",
  summary: "Contract address found on the homepage",
  ...overrides,
});

export const mockExtractedClaim = (overrides: Partial<ExtractedClaim> = {}): ExtractedClaim => ({
  claim: "Integrates with Raydium for token swaps",
  passCondition: "Pass if the site shows a working swap interface connected to Raydium",
  ...overrides,
});

export const mockTwitterProfile = (overrides: Partial<TwitterProfile> = {}): TwitterProfile => ({
  handle: "testtoken",
  bio: "Official TestToken account",
  followers: 1_200,
  ...overrides,
});

export const mockCostBreakdown = (overrides: Partial<CostBreakdown> = {}): CostBreakdown => ({
  socialData: 0.002,
  llm: 0.015,
  total: 0.017,
  ...overrides,
});

export const mockClaimVerdict = (overrides: Partial<ClaimVerdict> = {}): ClaimVerdict => ({
  claim: "Integrates with Raydium for token swaps",
  status: "verified",
  evidence: "Swap interface found on homepage with Raydium branding",
  reasonCode: "REAL_OUTPUT_OBSERVED",
  confidence: 0.85,
  ...overrides,
});

export const mockVerificationMetadata = (overrides: Partial<VerificationMetadata> = {}): VerificationMetadata => ({
  stepsUsed: 12,
  totalTimeMs: 45_000,
  apiCost: 0.03,
  llmCalls: 8,
  runId: "run-abc-123",
  ...overrides,
});

// ====================================================================
// Composed types — call leaf factories for nested objects
// ====================================================================

export const mockTwitterAnalysis = (overrides: Partial<TwitterAnalysis> = {}): TwitterAnalysis => ({
  profile: mockTwitterProfile(),
  claims: [mockExtractedClaim()],
  tweetsUsed: ["We just launched Raydium integration! Swap your tokens now."],
  cost: mockCostBreakdown(),
  ...overrides,
});

export const mockVerificationResult = (overrides: Partial<VerificationResult> = {}): VerificationResult => ({
  verdicts: [mockClaimVerdict()],
  metadata: mockVerificationMetadata(),
  ...overrides,
});

export const mockSprintResult = (overrides: Partial<SprintResult> = {}): SprintResult => ({
  tokenResult: mockToken(),
  domainCheckResult: mockDomainCheckResult(),
  checks: [mockSprintCheckResult()],
  pagesVisited: ["https://example.com"],
  durationMs: 1500,
  siteUnreachable: false,
  ...overrides,
});

export const mockVerificationPipelineResult = (
  overrides: Partial<VerificationPipelineResult> = {},
): VerificationPipelineResult => ({
  tokenResult: mockToken(),
  domainCheckResult: mockDomainCheckResult(),
  twitterResult: mockTwitterAnalysis(),
  claims: [mockExtractedClaim()],
  verificationResult: null,
  cacheStatus: "fresh",
  ...overrides,
});

export const mockVerificationStatusResponse = (
  overrides: Partial<VerificationStatusResponse> = {},
): VerificationStatusResponse => ({
  status: "completed",
  tokenResult: mockToken(),
  ...overrides,
});

export const mockQueueJobSummary = (overrides: Partial<QueueJobSummary> = {}): QueueJobSummary => ({
  jobId: "job-123",
  tokenAddress: "So1anaTestAddr3ss111111111111111111111111111",
  tokenName: "TestToken",
  tokenSymbol: "TEST",
  status: "waiting",
  progress: null,
  claimCount: 3,
  createdAt: Date.now(),
  ...overrides,
});

// ====================================================================
// Monitor types
// ====================================================================

export const mockMonitorFeedToken = (overrides: Partial<MonitorFeedToken> = {}): MonitorFeedToken => ({
  address: "MonitorMint111111111111111111111111111111111",
  symbol: "MON",
  name: "MonitorToken",
  image: null,
  twitterUrl: "https://x.com/monitortoken",
  twitterHandle: "monitortoken",
  websiteUrl: "https://monitortoken.com",
  detectedAt: new Date().toISOString(),
  status: "monitoring",
  ...overrides,
});

export const mockMonitorStatsPayload = (overrides: Partial<MonitorStatsPayload> = {}): MonitorStatsPayload => ({
  allTime: { totalLaunched: 500, utilityDetected: 25, verifiedCount: 10, droppedCount: 15 },
  today: { totalLaunched: 30, utilityDetected: 3, verifiedCount: 1, droppedCount: 2 },
  ...overrides,
});

export const mockMonitorTokensResponse = (
  overrides: Partial<MonitoredTokensPaginatedResponse> = {},
): MonitoredTokensPaginatedResponse => ({
  items: [mockMonitorFeedToken()],
  total: 1,
  page: 0,
  limit: 100,
  ...overrides,
});
