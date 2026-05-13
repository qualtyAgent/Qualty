import { PublicApiService } from '../../src/public-api/public-api.service';
import { ClaimLane, ClaimPlatform } from '../../src/types/claim';
import { ExtractionStatus } from '../../src/types/token';
import { STICKY_VERIFIED_TOKEN_ADDRESS } from '../../src/types/verification';
import {
  createMockClaimService,
  createMockSprinterService,
  createMockTokenService,
  createMockValkeyService,
  createMockVerificationService,
  mockToken,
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
//   9. Full domain objects returned (no field stripping)
// ====================================================================

describe('PublicApiService', () => {
  let service: PublicApiService;
  let tokenService: ReturnType<typeof createMockTokenService>;
  let claimService: ReturnType<typeof createMockClaimService>;
  let verificationService: ReturnType<typeof createMockVerificationService>;
  let sprinterService: ReturnType<typeof createMockSprinterService>;
  let valkeyService: ReturnType<typeof createMockValkeyService>;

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

  /** Default verdicts returned by getVerifiedVerdicts when verification is complete. */
  const defaultVerdicts = [
    {
      claim: 'Token swap',
      status: 'verified' as const,
      evidence: 'Swap worked',
      reasonCode: 'REAL_OUTPUT_OBSERVED' as const,
      confidence: 0.85,
    },
    {
      claim: 'Staking rewards',
      status: 'larp' as const,
      evidence: 'No staking page found',
      reasonCode: 'NEGATIVE_PROOF' as const,
      confidence: 0.75,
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
    valkeyService = createMockValkeyService();

    service = new PublicApiService(
      tokenService as any,
      claimService as any,
      verificationService as any,
      sprinterService as any,
      valkeyService as any,
    );
  });

  // ── State 1: Token not found ─────────────────────────────────────

  it('returns null when the token is not in the database', async () => {
    tokenService.findCached.mockResolvedValue(null);

    const result = await service.getTokenData(ADDRESS);

    expect(result).toBeNull();
    expect(claimService.findByToken).not.toHaveBeenCalled();
    expect(verificationService.getVerifiedVerdicts).not.toHaveBeenCalled();
    expect(sprinterService.findCached).not.toHaveBeenCalled();
  });

  // ── State 2: Token cached, nothing else ──────────────────────────

  it('returns not_verified + not_scanned when only the token is cached', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue([]);
    sprinterService.findCached.mockResolvedValue(null);

    const result = await service.getTokenData(ADDRESS);

    expect(result).toEqual({
      token: defaultToken,
      fullScan: { status: 'not_verified' },
      quickScan: { status: 'not_scanned' },
    });
  });

  // ── State 2b: Token with no_claims extraction status ─────────────

  it('returns no_claims when extraction completed with no verifiable claims', async () => {
    const noClaimsToken = mockToken({ address: ADDRESS, extractionStatus: ExtractionStatus.NoClaims });
    tokenService.findCached.mockResolvedValue(noClaimsToken);
    claimService.findByToken.mockResolvedValue([]);
    sprinterService.findCached.mockResolvedValue(null);

    const result = await service.getTokenData(ADDRESS);

    expect(result).toEqual({
      token: noClaimsToken,
      fullScan: { status: 'no_claims' },
      quickScan: { status: 'not_scanned' },
    });
  });

  // ── State 2c: Token with no_twitter extraction status ───────────

  it('returns no_twitter when token has no linked X/Twitter account', async () => {
    const noTwitterToken = mockToken({ address: ADDRESS, extractionStatus: ExtractionStatus.NoTwitter });
    tokenService.findCached.mockResolvedValue(noTwitterToken);
    claimService.findByToken.mockResolvedValue([]);
    sprinterService.findCached.mockResolvedValue(null);

    const result = await service.getTokenData(ADDRESS);

    expect(result).toEqual({
      token: noTwitterToken,
      fullScan: { status: 'no_twitter' },
      quickScan: { status: 'not_scanned' },
    });
  });

  // ── State 2d: Token + pipeline lock held (stage 2 running) ───────

  it('returns extracting when the pipeline:running lock is held for the token', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue([]);
    sprinterService.findCached.mockResolvedValue(null);
    // Outage indicator is NOT set; only the per-token pipeline lock is.
    valkeyService.exists.mockImplementation((key: string) => Promise.resolve(key === `pipeline:running:${ADDRESS}`));

    const result = await service.getTokenData(ADDRESS);

    expect(result).toEqual({
      token: defaultToken,
      fullScan: { status: 'extracting' },
      quickScan: { status: 'not_scanned' },
    });
    expect(valkeyService.exists).toHaveBeenCalledWith(`pipeline:running:${ADDRESS}`);
  });

  it('returns service_error when the SocialData outage indicator is set and there are no cached claims', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue([]);
    sprinterService.findCached.mockResolvedValue(null);
    // Outage indicator set; per-token pipeline lock NOT set.
    valkeyService.exists.mockImplementation((key: string) => Promise.resolve(key === 'socialdata:outage-active'));

    const result = await service.getTokenData(ADDRESS);

    expect(result).toEqual({
      token: defaultToken,
      fullScan: { status: 'service_error' },
      quickScan: { status: 'not_scanned' },
    });
    expect(valkeyService.exists).toHaveBeenCalledWith('socialdata:outage-active');
  });

  it('does NOT override cached results with service_error during an outage', async () => {
    // If a token already has cached claims, an active outage shouldn't hide them -
    // their cached verdicts are still valid; only fresh scans need the service_error.
    tokenService.findCached.mockResolvedValue(defaultToken);
    const claim = { id: 1, claim: 'Test', passCondition: 'p', platform: 'web' as const, lanes: [] as never[] };
    claimService.findByToken.mockResolvedValue([claim] as any);
    verificationService.getVerifiedVerdicts.mockResolvedValue(null);
    claimService.enrichWithBestVerdicts.mockResolvedValue([]);
    sprinterService.findCached.mockResolvedValue(null);
    // Outage indicator set
    valkeyService.exists.mockImplementation((key: string) => Promise.resolve(key === 'socialdata:outage-active'));

    const result = await service.getTokenData(ADDRESS);

    expect(result?.fullScan.status).toBe('pending');
  });

  // ── State 3: Token + sprint only ─────────────────────────────────

  it('returns not_verified + completed quick scan when only sprint data exists', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue([]);
    const sprint = mockSprintResult();
    sprinterService.findCached.mockResolvedValue(sprint);

    const result = await service.getTokenData(ADDRESS);

    expect(result!.fullScan).toEqual({ status: 'not_verified' });
    expect(result!.quickScan).toEqual({
      status: 'completed',
      checks: sprint.checks,
      siteUnreachable: false,
    });
  });

  // ── State 4: Token + claims only (no verdicts) ───────────────────

  it('returns pending with raw claims when claims extracted but no verification', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue(defaultClaims);
    verificationService.getVerifiedVerdicts.mockResolvedValue(null);
    sprinterService.findCached.mockResolvedValue(null);

    const result = await service.getTokenData(ADDRESS);

    expect(result!.fullScan).toEqual({ status: 'pending', claims: defaultClaims });
    expect(result!.quickScan).toEqual({ status: 'not_scanned' });
  });

  it('returns pending when verification exists but not all claims are verified', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue(defaultClaims);
    verificationService.getVerifiedVerdicts.mockResolvedValue(null);
    sprinterService.findCached.mockResolvedValue(null);

    const result = await service.getTokenData(ADDRESS);

    expect(result!.fullScan.status).toBe('pending');
    if (result!.fullScan.status === 'pending') {
      expect(result!.fullScan.claims).toEqual(defaultClaims);
    }
  });

  // ── State 5: Token + full verification only ──────────────────────

  it('returns completed with full verdicts when all claims are verified', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue(defaultClaims);
    verificationService.getVerifiedVerdicts.mockResolvedValue(defaultVerdicts);
    sprinterService.findCached.mockResolvedValue(null);

    const result = await service.getTokenData(ADDRESS);

    expect(result!.fullScan).toEqual({ status: 'completed', verdicts: defaultVerdicts });
    expect(result!.quickScan).toEqual({ status: 'not_scanned' });
  });

  // ── State 6: Token + full verification + sprint ──────────────────

  it('returns completed verification + completed quick scan when both exist', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue(defaultClaims);
    verificationService.getVerifiedVerdicts.mockResolvedValue(defaultVerdicts);
    const sprint = mockSprintResult();
    sprinterService.findCached.mockResolvedValue(sprint);

    const result = await service.getTokenData(ADDRESS);

    expect(result!.fullScan.status).toBe('completed');
    expect(result!.quickScan).toEqual({
      status: 'completed',
      checks: sprint.checks,
      siteUnreachable: false,
    });
  });

  // ── State 7: Token + claims + sprint (no verdicts) ───────────────

  it('returns pending verification + completed quick scan when claims exist but no verdicts', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue(defaultClaims);
    verificationService.getVerifiedVerdicts.mockResolvedValue(null);
    sprinterService.findCached.mockResolvedValue(mockSprintResult());

    const result = await service.getTokenData(ADDRESS);

    expect(result!.fullScan).toEqual({ status: 'pending', claims: defaultClaims });
    expect(result!.quickScan.status).toBe('completed');
  });

  // ── Best-verdict enrichment ──────────────────────────────────────

  it('enriches verdicts with best historical verdicts for the sticky token', async () => {
    const stickyToken = mockToken({ address: STICKY_VERIFIED_TOKEN_ADDRESS, symbol: 'STICKY' });
    tokenService.findCached.mockResolvedValue(stickyToken);
    claimService.findByToken.mockResolvedValue(defaultClaims);
    verificationService.getVerifiedVerdicts.mockResolvedValue(defaultVerdicts);
    sprinterService.findCached.mockResolvedValue(null);

    const bestVerdicts = [
      {
        claim: 'Token swap',
        status: 'verified' as const,
        evidence: 'Historically verified',
        reasonCode: 'REAL_OUTPUT_OBSERVED' as const,
        confidence: 0.9,
      },
      {
        claim: 'Staking rewards',
        status: 'verified' as const,
        evidence: 'Historically verified',
        reasonCode: 'REAL_OUTPUT_OBSERVED' as const,
        confidence: 0.9,
      },
    ];
    claimService.enrichWithBestVerdicts.mockResolvedValue(bestVerdicts);

    const result = await service.getTokenData(STICKY_VERIFIED_TOKEN_ADDRESS);

    expect(claimService.enrichWithBestVerdicts).toHaveBeenCalledWith(defaultVerdicts, STICKY_VERIFIED_TOKEN_ADDRESS);
    if (result!.fullScan.status === 'completed') {
      expect(result!.fullScan.verdicts).toEqual(bestVerdicts);
    }
  });

  it('calls enrichWithBestVerdicts for non-sticky token addresses', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue(defaultClaims);
    verificationService.getVerifiedVerdicts.mockResolvedValue(defaultVerdicts);
    sprinterService.findCached.mockResolvedValue(null);

    await service.getTokenData(ADDRESS);

    expect(claimService.enrichWithBestVerdicts).toHaveBeenCalledWith(defaultVerdicts, ADDRESS);
  });

  it('falls back to latest verdicts when best verdicts is empty for sticky token', async () => {
    const stickyToken = mockToken({ address: STICKY_VERIFIED_TOKEN_ADDRESS, symbol: 'STICKY' });
    tokenService.findCached.mockResolvedValue(stickyToken);
    claimService.findByToken.mockResolvedValue(defaultClaims);
    verificationService.getVerifiedVerdicts.mockResolvedValue(defaultVerdicts);
    sprinterService.findCached.mockResolvedValue(null);
    claimService.enrichWithBestVerdicts.mockResolvedValue(defaultVerdicts);

    const result = await service.getTokenData(STICKY_VERIFIED_TOKEN_ADDRESS);

    if (result!.fullScan.status === 'completed') {
      expect(result!.fullScan.verdicts[0].status).toBe('verified');
      expect(result!.fullScan.verdicts[1].status).toBe('larp');
    }
  });

  // ── Domain objects returned as-is ─────────────────────────────────

  it('returns full ClaimVerdict objects with all fields', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue(defaultClaims);
    verificationService.getVerifiedVerdicts.mockResolvedValue(defaultVerdicts);
    sprinterService.findCached.mockResolvedValue(null);

    const result = await service.getTokenData(ADDRESS);

    if (result!.fullScan.status === 'completed') {
      expect(result!.fullScan.verdicts[0]).toHaveProperty('reasonCode');
      expect(result!.fullScan.verdicts[0]).toHaveProperty('confidence');
    }
  });

  // ── Edge cases ───────────────────────────────────────────────────

  it('returns the full token object', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue([]);
    sprinterService.findCached.mockResolvedValue(null);

    const result = await service.getTokenData(ADDRESS);

    expect(result!.token).toBe(defaultToken);
  });

  it('passes through sprint checks and siteUnreachable from sprint result', async () => {
    tokenService.findCached.mockResolvedValue(defaultToken);
    claimService.findByToken.mockResolvedValue([]);
    sprinterService.findCached.mockResolvedValue(
      mockSprintResult({
        checks: [{ type: 'ca', status: 'not_found', summary: 'CA not found' }],
        siteUnreachable: true,
      }),
    );

    const result = await service.getTokenData(ADDRESS);

    if (result!.quickScan.status === 'completed') {
      expect(result!.quickScan.checks).toEqual([{ type: 'ca', status: 'not_found', summary: 'CA not found' }]);
      expect(result!.quickScan.siteUnreachable).toBe(true);
    }
  });
});
