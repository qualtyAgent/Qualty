import { PublicApiService } from '../../src/public-api/public-api.service';
import { ClaimLane, ClaimPlatform } from '../../src/types/claim';
import { STICKY_VERIFIED_TOKEN_ADDRESS } from '../../src/types/verification';
import {
  createMockClaimService,
  createMockSprinterService,
  createMockTokenService,
  createMockVerificationService,
  mockToken,
  mockVerificationEntity,
} from '../mocks/factories';

// ====================================================================
// PublicApiService tests — covers every state in the response matrix:
//   1. Token not found → null
//   2. Token cached, nothing else
//   3. Token + sprint only
//   4. Token + claims only (no verdicts)
//   5. Token + full verification only
//   6. Token + full verification + sprint
//   7. Token + claims + sprint (no verdicts)
//   8. Best-verdict enrichment for sticky token address
//   9. Verdict mapping strips internal fields
// ====================================================================

describe('PublicApiService', () => {
  let service: PublicApiService;
  let tokenService: ReturnType<typeof createMockTokenService>;
  let claimService: ReturnType<typeof createMockClaimService>;
  let verificationService: ReturnType<typeof createMockVerificationService>;
  let sprinterService: ReturnType<typeof createMockSprinterService>;

  // Shared test data
  const ADDRESS = 'So1anaAddr3ss';

  const defaultToken = mockToken({ address: ADDRESS, symbol: 'TEST', image: 'https://img.test/logo.png' });
  const defaultClaims = [
    {
      claim: 'Token swap',
      passCondition: 'Pass if swap works',
      platform: ClaimPlatform.Web,
      lanes: ['ui'] as ClaimLane[],
    },
    {
      claim: 'Staking rewards',
      passCondition: 'Pass if APY shown',
      platform: ClaimPlatform.Web,
      lanes: ['ui'] as ClaimLane[],
    },
  ];

  /** Builds a sprint result with CA and socials checks. */
  const mockSprintResult = (overrides: Record<string, unknown> = {}) => ({
    checks: [
      { type: 'ca' as const, status: 'match' as const, summary: 'CA found' },
      { type: 'social_twitter' as const, status: 'mismatch' as const, summary: 'Twitter mismatch' },
    ],
    pagesVisited: ['https://testtoken.com'],
    durationMs: 1500,
    siteUnreachable: false,
    domainCheckResult: null,
    ...overrides,
  });

  beforeEach(() => {
    jest.clearAllMocks();

    tokenService = createMockTokenService();
    claimService = createMockClaimService();
    verificationService = createMockVerificationService();
    sprinterService = createMockSprinterService();

    service = new PublicApiService(
      tokenService as any,
      claimService as any,
      verificationService as any,
      sprinterService as any,
    );
  });

  // ── State 1: Token not found ─────────────────────────────────────

  it('returns null when the token is not in the database', async () => {
    tokenService.findCached.mockResolvedValue(null);

    const result = await service.getTokenData(ADDRESS);

    expect(result).toBeNull();
    // Should not proceed to check claims/verification/sprint
    expect(claimService.findByToken).not.toHaveBeenCalled();
    expect(verificationService.findLatestNonFailed).not.toHaveBeenCalled();
    expect(sprinterService.findCached).not.toHaveBeenCalled();
  });

  // ── State 2: Token cached, nothing else ──────────────────────────

  it('returns not_verified + not_scanned when only the token is cached', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue([]);
    sprinterService.findCached.mockResolvedValue(null);

    const result = await service.getTokenData(ADDRESS);

    expect(result).toEqual({
      address: ADDRESS,
      symbol: 'TEST',
      image: 'https://img.test/logo.png',
      verification: { status: 'not_verified', claims: [] },
      quickScan: { status: 'not_scanned' },
    });
  });

  // ── State 3: Token + sprint only ─────────────────────────────────

  it('returns not_verified + completed when only sprint data exists', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue([]);
    sprinterService.findCached.mockResolvedValue(mockSprintResult());

    const result = await service.getTokenData(ADDRESS);

    expect(result!.verification).toEqual({ status: 'not_verified', claims: [] });
    expect(result!.quickScan).toEqual({
      status: 'completed',
      caStatus: 'match',
      socialsStatus: 'mismatch',
      siteUnreachable: false,
    });
  });

  // ── State 4: Token + claims only (no verdicts) ───────────────────

  it('returns pending with verifying claims when claims extracted but no verification', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue(defaultClaims);
    verificationService.findLatestNonFailed.mockResolvedValue(null);
    sprinterService.findCached.mockResolvedValue(null);

    const result = await service.getTokenData(ADDRESS);

    expect(result!.verification).toEqual({
      status: 'pending',
      claims: [
        { claim: 'Token swap', status: 'verifying' },
        { claim: 'Staking rewards', status: 'verifying' },
      ],
    });
    expect(result!.quickScan).toEqual({ status: 'not_scanned' });
  });

  it('returns pending when verification exists but not all claims are verified', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue(defaultClaims);
    // Verification with no verdicts (allClaimsVerified = false)
    verificationService.findLatestNonFailed.mockResolvedValue(mockVerificationEntity({ allVerified: false }));
    sprinterService.findCached.mockResolvedValue(null);

    const result = await service.getTokenData(ADDRESS);

    expect(result!.verification.status).toBe('pending');
    expect(result!.verification.claims).toEqual([
      { claim: 'Token swap', status: 'verifying' },
      { claim: 'Staking rewards', status: 'verifying' },
    ]);
  });

  // ── State 5: Token + full verification only ──────────────────────

  it('returns completed with verdicts when all claims are verified', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue(defaultClaims);
    verificationService.findLatestNonFailed.mockResolvedValue(mockVerificationEntity({ allVerified: true }));
    sprinterService.findCached.mockResolvedValue(null);

    const result = await service.getTokenData(ADDRESS);

    expect(result!.verification.status).toBe('completed');
    expect(result!.verification.claims).toEqual([
      { claim: 'Token swap', status: 'verified', evidence: 'Swap worked' },
      { claim: 'Staking rewards', status: 'larp', evidence: 'No staking page found' },
    ]);
    expect(result!.quickScan).toEqual({ status: 'not_scanned' });
  });

  // ── State 6: Token + full verification + sprint ──────────────────

  it('returns completed verification + completed quick scan when both exist', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue(defaultClaims);
    verificationService.findLatestNonFailed.mockResolvedValue(mockVerificationEntity({ allVerified: true }));
    sprinterService.findCached.mockResolvedValue(mockSprintResult());

    const result = await service.getTokenData(ADDRESS);

    expect(result!.verification.status).toBe('completed');
    expect(result!.verification.claims).toHaveLength(2);
    expect(result!.quickScan).toEqual({
      status: 'completed',
      caStatus: 'match',
      socialsStatus: 'mismatch',
      siteUnreachable: false,
    });
  });

  // ── State 7: Token + claims + sprint (no verdicts) ───────────────

  it('returns pending verification + completed quick scan when claims exist but no verdicts', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue(defaultClaims);
    verificationService.findLatestNonFailed.mockResolvedValue(null);
    sprinterService.findCached.mockResolvedValue(mockSprintResult());

    const result = await service.getTokenData(ADDRESS);

    expect(result!.verification).toEqual({
      status: 'pending',
      claims: [
        { claim: 'Token swap', status: 'verifying' },
        { claim: 'Staking rewards', status: 'verifying' },
      ],
    });
    expect(result!.quickScan.status).toBe('completed');
  });

  // ── Best-verdict enrichment ──────────────────────────────────────

  it('enriches verdicts with best historical verdicts for the sticky token', async () => {
    const stickyToken = mockToken({ address: STICKY_VERIFIED_TOKEN_ADDRESS, symbol: 'STICKY' });
    tokenService.findCached.mockResolvedValue(stickyToken);
    claimService.findByToken.mockResolvedValue(defaultClaims);
    verificationService.findLatestNonFailed.mockResolvedValue(mockVerificationEntity({ allVerified: true }));
    sprinterService.findCached.mockResolvedValue(null);

    // Best verdicts override — both verified
    const bestVerdicts = [
      { claim: 'Token swap', status: 'verified' as const, evidence: 'Historically verified' },
      { claim: 'Staking rewards', status: 'verified' as const, evidence: 'Historically verified' },
    ];
    claimService.findBestVerdicts.mockResolvedValue(bestVerdicts);

    const result = await service.getTokenData(STICKY_VERIFIED_TOKEN_ADDRESS);

    expect(claimService.findBestVerdicts).toHaveBeenCalledWith(STICKY_VERIFIED_TOKEN_ADDRESS);
    expect(result!.verification.claims).toEqual([
      { claim: 'Token swap', status: 'verified', evidence: 'Historically verified' },
      { claim: 'Staking rewards', status: 'verified', evidence: 'Historically verified' },
    ]);
  });

  it('does not enrich verdicts for non-sticky token addresses', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue(defaultClaims);
    verificationService.findLatestNonFailed.mockResolvedValue(mockVerificationEntity({ allVerified: true }));
    sprinterService.findCached.mockResolvedValue(null);

    await service.getTokenData(ADDRESS);

    expect(claimService.findBestVerdicts).not.toHaveBeenCalled();
  });

  it('falls back to latest verdicts when best verdicts is empty for sticky token', async () => {
    const stickyToken = mockToken({ address: STICKY_VERIFIED_TOKEN_ADDRESS, symbol: 'STICKY' });
    tokenService.findCached.mockResolvedValue(stickyToken);
    claimService.findByToken.mockResolvedValue(defaultClaims);
    verificationService.findLatestNonFailed.mockResolvedValue(mockVerificationEntity({ allVerified: true }));
    sprinterService.findCached.mockResolvedValue(null);
    claimService.findBestVerdicts.mockResolvedValue([]);

    const result = await service.getTokenData(STICKY_VERIFIED_TOKEN_ADDRESS);

    // Should fall back to the verification entity's verdicts
    expect(result!.verification.claims[0].status).toBe('verified');
    expect(result!.verification.claims[1].status).toBe('larp');
  });

  // ── Verdict mapping strips internal fields ───────────────────────

  it('strips reasonCode, confidence, and preconditionsMissing from verdicts', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue(defaultClaims);

    // Create a verification entity with extra internal fields on verdicts
    const verEntity = mockVerificationEntity({ allVerified: true });
    // Add internal fields to the verdict entities (they come through toClaimVerdict)
    verificationService.findLatestNonFailed.mockResolvedValue(verEntity);
    sprinterService.findCached.mockResolvedValue(null);

    const result = await service.getTokenData(ADDRESS);

    // Verify no internal fields leak through
    for (const claim of result!.verification.claims) {
      expect(claim).not.toHaveProperty('reasonCode');
      expect(claim).not.toHaveProperty('confidence');
      expect(claim).not.toHaveProperty('preconditionsMissing');
    }
  });

  // ── Edge cases ───────────────────────────────────────────────────

  it('omits image from response when token has no image', async () => {
    const tokenNoImage = mockToken({ address: ADDRESS, symbol: 'TEST', image: undefined });
    tokenService.findCached.mockResolvedValue(tokenNoImage);
    claimService.findByToken.mockResolvedValue([]);
    sprinterService.findCached.mockResolvedValue(null);

    const result = await service.getTokenData(ADDRESS);

    expect(result!.image).toBeUndefined();
  });

  it('omits evidence from claim when verdict has no evidence', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue([defaultClaims[0]]);

    // Create a verification with a verdict that has no evidence
    const verEntity = mockVerificationEntity({ allVerified: true });
    // Override the toVerificationResult to return a verdict without evidence
    jest.spyOn(verEntity, 'toVerificationResult').mockReturnValue({
      verdicts: [{ claim: 'Token swap', status: 'verified' }],
      metadata: { stepsUsed: 1, totalTimeMs: 1000, runId: 'run-1' },
    });
    verificationService.findLatestNonFailed.mockResolvedValue(verEntity);
    sprinterService.findCached.mockResolvedValue(null);

    const result = await service.getTokenData(ADDRESS);

    expect(result!.verification.claims[0]).toEqual({ claim: 'Token swap', status: 'verified' });
    expect(result!.verification.claims[0]).not.toHaveProperty('evidence');
  });

  it('handles sprint with only CA check (no socials check)', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue([]);
    sprinterService.findCached.mockResolvedValue(
      mockSprintResult({
        checks: [{ type: 'ca', status: 'not_found', summary: 'CA not found' }],
      }),
    );

    const result = await service.getTokenData(ADDRESS);

    expect(result!.quickScan).toEqual({
      status: 'completed',
      caStatus: 'not_found',
      socialsStatus: undefined,
      siteUnreachable: false,
    });
  });

  it('includes siteUnreachable: true when sprint site was unreachable', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue([]);
    sprinterService.findCached.mockResolvedValue(
      mockSprintResult({
        checks: [],
        siteUnreachable: true,
      }),
    );

    const result = await service.getTokenData(ADDRESS);

    expect(result!.quickScan.siteUnreachable).toBe(true);
  });
});
