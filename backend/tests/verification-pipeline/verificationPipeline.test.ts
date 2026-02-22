import { VerificationEntity } from '../../src/infrastructure/persistence/entities/verification.entity';
import { ClaimService } from '../../src/services/claim.service';
import { TokenMetadataService } from '../../src/services/token-metadata.service';
import { TokenService } from '../../src/services/token.service';
import { VerificationPipelineService } from '../../src/services/verification-pipeline.service';
import { VerificationService } from '../../src/services/verification.service';
import { Token } from '../../src/types/token';
import { TwitterProfile } from '../../src/types/twitter';
import { VerificationResult } from '../../src/types/verification';
import {
  mockToken,
  mockTwitterProfile,
  mockTwitterResult,
  mockVerificationEntity,
  mockVerificationResult,
} from '../mocks/factories';

// ====================================================================
// Mock service constructors — creates jest.fn() stubs for each method.
// These are test-specific (not shared) because they're tightly coupled
// to the VerificationPipelineService constructor signature.
// ====================================================================

const createMockTokenService = () =>
  ({
    findCached: jest.fn<Promise<Token | null>, [string]>(),
    save: jest.fn<Promise<void>, [Token]>(),
    getTwitterProfile: jest.fn<Promise<TwitterProfile | null>, [string]>(),
    updateTwitterProfile: jest.fn<Promise<void>, [string, TwitterProfile]>(),
  }) as unknown as jest.Mocked<TokenService>;

const createMockTokenMetadataService = () =>
  ({
    fetchToken: jest.fn<Promise<Token | null>, [string]>(),
  }) as unknown as jest.Mocked<TokenMetadataService>;

const createMockClaimService = () =>
  ({
    extractClaims: jest.fn(),
    saveVerdicts: jest.fn<Promise<void>, [number, unknown[]]>(),
  }) as unknown as jest.Mocked<ClaimService>;

const createMockVerificationService = () =>
  ({
    findLatest: jest.fn<Promise<VerificationEntity | null>, [string]>(),
    createWithClaims: jest.fn(),
    saveResults: jest.fn<Promise<void>, [number, VerificationResult]>(),
    verify: jest.fn<Promise<VerificationResult>, [string, unknown[]]>(),
  }) as unknown as jest.Mocked<VerificationService>;

// ====================================================================
// Tests
// ====================================================================

describe('VerificationPipelineService.run()', () => {
  // Shared mocks — reset before each test
  let tokenService: jest.Mocked<TokenService>;
  let tokenMetadataService: jest.Mocked<TokenMetadataService>;
  let claimService: jest.Mocked<ClaimService>;
  let verificationService: jest.Mocked<VerificationService>;
  let pipeline: VerificationPipelineService;
  let sendLog: jest.Mock;

  beforeEach(() => {
    tokenService = createMockTokenService();
    tokenMetadataService = createMockTokenMetadataService();
    claimService = createMockClaimService();
    verificationService = createMockVerificationService();

    // Construct the service manually with mocked dependencies (no NestJS DI)
    pipeline = new VerificationPipelineService(
      tokenService,
      tokenMetadataService,
      claimService,
      verificationService,
    );

    sendLog = jest.fn();
  });

  // ============================
  // Stage 1: Token metadata
  // ============================

  test('returns error when token is not found', async () => {
    tokenMetadataService.fetchToken.mockResolvedValue(null);

    const result = await pipeline.run('unknown-address', false, sendLog);

    expect(result.error).toBe('Token not found on DexScreener or pump.fun');
    expect(result.cacheStatus).toBe('fresh');
    expect(result.tokenResult).toBeUndefined();

    // Should not proceed to any other stage
    expect(claimService.extractClaims).not.toHaveBeenCalled();
    expect(verificationService.verify).not.toHaveBeenCalled();
  });

  test('exits early with token + domain check when no twitter is linked', async () => {
    const token = mockToken({ twitter: undefined });
    tokenMetadataService.fetchToken.mockResolvedValue(token);

    const result = await pipeline.run('no-twitter-addr', false, sendLog);

    expect(result.tokenResult).toEqual(token);
    expect(result.domainCheckResult).not.toBeNull();
    expect(result.twitterResult).toBeNull();
    expect(result.verificationResult).toBeNull();

    // Should not attempt claim extraction or verification
    expect(claimService.extractClaims).not.toHaveBeenCalled();
    expect(verificationService.verify).not.toHaveBeenCalled();
  });

  // ============================
  // Full pipeline paths
  // ============================

  test('runs full pipeline on fresh scan', async () => {
    const token = mockToken();
    const twitterResult = mockTwitterResult();
    const verificationResult = mockVerificationResult();

    // Stage 1: no cache → fetch
    tokenService.findCached.mockResolvedValue(null);
    tokenMetadataService.fetchToken.mockResolvedValue(token);

    // Stage 2: no existing verification → extract
    verificationService.findLatest.mockResolvedValue(null);
    claimService.extractClaims.mockResolvedValue(twitterResult);
    verificationService.createWithClaims.mockResolvedValue(mockVerificationEntity({ id: 42 }));

    // Stage 3: verify
    verificationService.verify.mockResolvedValue(verificationResult);

    const result = await pipeline.run('fresh-addr', false, sendLog);

    expect(result.cacheStatus).toBe('fresh');
    expect(result.tokenResult).toEqual(token);
    expect(result.twitterResult).toEqual(twitterResult);
    expect(result.verificationResult).toEqual(verificationResult);

    // Verify persistence calls
    expect(tokenService.save).toHaveBeenCalledWith(token);
    expect(tokenService.updateTwitterProfile).toHaveBeenCalledWith('fresh-addr', twitterResult.profile);
    expect(verificationService.createWithClaims).toHaveBeenCalled();
    expect(verificationService.saveResults).toHaveBeenCalledWith(42, verificationResult);
  });

  test('returns full cache when token + claims + verdicts all exist', async () => {
    const token = mockToken();
    const cachedVerification = mockVerificationEntity({ allVerified: true });

    tokenService.findCached.mockResolvedValue(token);
    verificationService.findLatest.mockResolvedValue(cachedVerification);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());

    const result = await pipeline.run('cached-addr', false, sendLog);

    expect(result.cacheStatus).toBe('full_cache');
    expect(result.verificationResult).not.toBeNull();

    // No external API calls should be made
    expect(tokenMetadataService.fetchToken).not.toHaveBeenCalled();
    expect(claimService.extractClaims).not.toHaveBeenCalled();
    expect(verificationService.verify).not.toHaveBeenCalled();
  });

  test('runs only browser verification when claims are cached but not verified', async () => {
    const token = mockToken();
    const cachedVerification = mockVerificationEntity({ id: 7, allVerified: false });
    const verificationResult = mockVerificationResult();

    tokenService.findCached.mockResolvedValue(token);
    verificationService.findLatest.mockResolvedValue(cachedVerification);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());
    verificationService.verify.mockResolvedValue(verificationResult);

    const result = await pipeline.run('claims-cached-addr', false, sendLog);

    expect(result.cacheStatus).toBe('claims_cached');
    expect(result.verificationResult).toEqual(verificationResult);

    // Claim extraction should NOT run (claims are cached)
    expect(claimService.extractClaims).not.toHaveBeenCalled();

    // Browser verification SHOULD run
    expect(verificationService.verify).toHaveBeenCalled();
    expect(verificationService.saveResults).toHaveBeenCalledWith(7, verificationResult);
  });

  test('runs extraction + verification when token is cached but no claims exist', async () => {
    const token = mockToken();
    const twitterResult = mockTwitterResult();
    const verificationResult = mockVerificationResult();

    // Token cache hit
    tokenService.findCached.mockResolvedValue(token);

    // No existing verification → must extract
    verificationService.findLatest.mockResolvedValue(null);
    claimService.extractClaims.mockResolvedValue(twitterResult);
    verificationService.createWithClaims.mockResolvedValue(mockVerificationEntity({ id: 99 }));
    verificationService.verify.mockResolvedValue(verificationResult);

    const result = await pipeline.run('token-cached-addr', false, sendLog);

    expect(result.cacheStatus).toBe('token_cached');

    // Token should NOT be re-fetched
    expect(tokenMetadataService.fetchToken).not.toHaveBeenCalled();

    // But extraction + verification should run
    expect(claimService.extractClaims).toHaveBeenCalled();
    expect(verificationService.verify).toHaveBeenCalled();
  });

  // ============================
  // Force re-scan
  // ============================

  test('force re-scan bypasses all cache', async () => {
    const token = mockToken();
    const twitterResult = mockTwitterResult();
    const verificationResult = mockVerificationResult();

    tokenMetadataService.fetchToken.mockResolvedValue(token);
    claimService.extractClaims.mockResolvedValue(twitterResult);
    verificationService.createWithClaims.mockResolvedValue(mockVerificationEntity({ id: 55 }));
    verificationService.verify.mockResolvedValue(verificationResult);

    const result = await pipeline.run('force-addr', true, sendLog);

    expect(result.cacheStatus).toBe('fresh');

    // Cache should not be consulted at all
    expect(tokenService.findCached).not.toHaveBeenCalled();
    expect(verificationService.findLatest).not.toHaveBeenCalled();

    // Full pipeline runs
    expect(tokenMetadataService.fetchToken).toHaveBeenCalledWith('force-addr');
    expect(claimService.extractClaims).toHaveBeenCalled();
    expect(verificationService.verify).toHaveBeenCalled();
  });

  // ============================
  // Early exits
  // ============================

  test('exits early when no claims are extracted', async () => {
    const token = mockToken();

    tokenMetadataService.fetchToken.mockResolvedValue(token);
    verificationService.findLatest.mockResolvedValue(null);
    claimService.extractClaims.mockResolvedValue({ profile: mockTwitterProfile(), claims: [] });

    const result = await pipeline.run('no-claims-addr', false, sendLog);

    expect(result.twitterResult).toEqual({ profile: mockTwitterProfile(), claims: [] });
    expect(result.verificationResult).toBeNull();

    // Browser verification should NOT run
    expect(verificationService.verify).not.toHaveBeenCalled();
  });

  test('skips browser verification when token has no website', async () => {
    const token = mockToken({ website: undefined });
    const twitterResult = mockTwitterResult();

    tokenMetadataService.fetchToken.mockResolvedValue(token);
    verificationService.findLatest.mockResolvedValue(null);
    claimService.extractClaims.mockResolvedValue(twitterResult);
    verificationService.createWithClaims.mockResolvedValue(mockVerificationEntity({ id: 33 }));

    const result = await pipeline.run('no-website-addr', false, sendLog);

    expect(result.twitterResult).toEqual(twitterResult);
    expect(result.verificationResult).toBeNull();

    // Claims were extracted and persisted, but verification was skipped
    expect(claimService.extractClaims).toHaveBeenCalled();
    expect(verificationService.verify).not.toHaveBeenCalled();
  });

  // ============================
  // Logging
  // ============================

  test('sends log messages at each pipeline stage', async () => {
    const token = mockToken();
    const twitterResult = mockTwitterResult();
    const verificationResult = mockVerificationResult();

    tokenMetadataService.fetchToken.mockResolvedValue(token);
    verificationService.findLatest.mockResolvedValue(null);
    claimService.extractClaims.mockResolvedValue(twitterResult);
    verificationService.createWithClaims.mockResolvedValue(mockVerificationEntity({ id: 1 }));
    verificationService.verify.mockResolvedValue(verificationResult);

    await pipeline.run('log-addr', false, sendLog);

    // Collect all log messages sent during the run
    const logs = sendLog.mock.calls.map((call: [string]) => call[0]);

    // Stage 1: token fetch
    expect(logs.some((l) => l.includes('Fetching token metadata'))).toBe(true);
    expect(logs.some((l) => l.includes('TestToken'))).toBe(true);

    // Domain check
    expect(logs.some((l) => l.includes('Domain check'))).toBe(true);

    // Stage 2: claim extraction
    expect(logs.some((l) => l.includes('Extracting claims'))).toBe(true);
    expect(logs.some((l) => l.includes('Extracted 2 claim(s)'))).toBe(true);

    // Stage 3: verification
    expect(logs.some((l) => l.includes('Verifying 2 claim(s)'))).toBe(true);
    expect(logs.some((l) => l.includes('Done:'))).toBe(true);
  });
});
