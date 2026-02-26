import { ValkeyService } from '../../src/infrastructure/queue/valkey.service';
import { VerificationEntity } from '../../src/infrastructure/persistence/entities/verification.entity';
import { ClaimService } from '../../src/services/claim.service';
import { QueueService } from '../../src/services/queue.service';
import { TokenMetadataService } from '../../src/services/token-metadata.service';
import { TokenService } from '../../src/services/token.service';
import { VerificationPipelineService } from '../../src/services/verification-pipeline.service';
import { VerificationService } from '../../src/services/verification.service';
import { Token } from '../../src/types/token';
import { TwitterProfile } from '../../src/types/twitter';
import { SseContext } from '../../src/utils/sse-context';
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
    saveForToken: jest.fn<Promise<void>, [string, unknown[]]>(),
    saveVerdicts: jest.fn<Promise<void>, [number, string, unknown[]]>(),
    findByToken: jest.fn().mockResolvedValue([]),
    findBestVerdicts: jest.fn().mockResolvedValue([]),
  }) as unknown as jest.Mocked<ClaimService>;

const createMockVerificationService = () =>
  ({
    findLatest: jest.fn<Promise<VerificationEntity | null>, [string]>(),
    createRun: jest.fn(),
    setJobId: jest.fn<Promise<void>, [number, string]>(),
    deleteRun: jest.fn<Promise<void>, [number]>(),
    saveResults: jest.fn<Promise<void>, [number, string, unknown]>(),
    verify: jest.fn(),
  }) as unknown as jest.Mocked<VerificationService>;

const createMockQueueService = () =>
  ({
    enqueueVerification: jest.fn().mockResolvedValue({ jobId: 'job-uuid-123', created: true }),
  }) as unknown as jest.Mocked<QueueService>;

const createMockValkeyService = () =>
  ({
    set: jest.fn<Promise<void>, [string, unknown, number?]>().mockResolvedValue(undefined),
    del: jest.fn<Promise<void>, [string]>().mockResolvedValue(undefined),
    exists: jest.fn<Promise<boolean>, [string]>().mockResolvedValue(false),
  }) as unknown as jest.Mocked<ValkeyService>;

// ====================================================================
// Tests
// ====================================================================

describe('VerificationPipelineService.run()', () => {
  // Shared mocks — reset before each test
  let tokenService: jest.Mocked<TokenService>;
  let tokenMetadataService: jest.Mocked<TokenMetadataService>;
  let claimService: jest.Mocked<ClaimService>;
  let verificationService: jest.Mocked<VerificationService>;
  let queueService: jest.Mocked<QueueService>;
  let valkeyService: jest.Mocked<ValkeyService>;
  let pipeline: VerificationPipelineService;
  let sendLog: jest.Mock;

  /**
   * Runs the pipeline inside an SSE context so that SseContext.getInstance().sendLog()
   * calls are captured by the mock. This replaces the old pattern where sendLog was
   * passed as a parameter to pipeline.run().
   */
  const runPipeline = (address: string, force: boolean) =>
    SseContext.getInstance().run(sendLog, () => pipeline.run(address, force));

  beforeEach(() => {
    tokenService = createMockTokenService();
    tokenMetadataService = createMockTokenMetadataService();
    claimService = createMockClaimService();
    verificationService = createMockVerificationService();
    queueService = createMockQueueService();
    valkeyService = createMockValkeyService();

    // Construct the service manually with mocked dependencies (no NestJS DI)
    pipeline = new VerificationPipelineService(
      tokenService,
      tokenMetadataService,
      claimService,
      verificationService,
      queueService,
      valkeyService,
    );

    sendLog = jest.fn();
  });

  // ============================
  // Stage 1: Token metadata
  // ============================

  test('returns error when token is not found', async () => {
    tokenMetadataService.fetchToken.mockResolvedValue(null);

    const result = await runPipeline('unknown-address', false);

    expect(result.error).toBe('Token not found, Only solana tokens are currently accepted');
    expect(result.cacheStatus).toBe('fresh');
    expect(result.tokenResult).toBeUndefined();

    // Should not proceed to any other stage
    expect(claimService.extractClaims).not.toHaveBeenCalled();
    expect(queueService.enqueueVerification).not.toHaveBeenCalled();
  });

  test('exits early with token + domain check when no twitter is linked', async () => {
    const token = mockToken({ twitter: undefined });
    tokenMetadataService.fetchToken.mockResolvedValue(token);

    const result = await runPipeline('no-twitter-addr', false);

    expect(result.tokenResult).toEqual(token);
    expect(result.domainCheckResult).not.toBeNull();
    expect(result.twitterResult).toBeNull();
    expect(result.verificationResult).toBeNull();

    // Should not attempt claim extraction or queue enqueue
    expect(claimService.extractClaims).not.toHaveBeenCalled();
    expect(queueService.enqueueVerification).not.toHaveBeenCalled();
  });

  // ============================
  // Full pipeline paths
  // ============================

  test('runs full pipeline on fresh scan and enqueues verification job', async () => {
    const token = mockToken();
    const twitterResult = mockTwitterResult();

    // Stage 1: no cache → fetch
    tokenService.findCached.mockResolvedValue(null);
    tokenMetadataService.fetchToken.mockResolvedValue(token);

    // Stage 2: no existing claims → extract
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    claimService.extractClaims.mockResolvedValue(twitterResult);
    verificationService.createRun.mockResolvedValue(mockVerificationEntity({ id: 42 }));

    const result = await runPipeline('fresh-addr', false);

    expect(result.cacheStatus).toBe('fresh');
    expect(result.tokenResult).toEqual(token);
    expect(result.twitterResult).toEqual(twitterResult);
    // Verification result is null because stage 3 is async (enqueued, not executed)
    expect(result.verificationResult).toBeNull();
    expect(result.jobId).toBe('job-uuid-123');

    // Verify persistence calls
    expect(tokenService.save).toHaveBeenCalledWith(token);
    expect(tokenService.updateTwitterProfile).toHaveBeenCalledWith('fresh-addr', twitterResult.profile);
    expect(claimService.saveForToken).toHaveBeenCalled();
    expect(verificationService.createRun).toHaveBeenCalled();
    expect(queueService.enqueueVerification).toHaveBeenCalled();
    expect(verificationService.setJobId).toHaveBeenCalledWith(42, 'job-uuid-123');
  });

  test('returns full cache when token + claims + verdicts all exist', async () => {
    const token = mockToken();
    const cachedVerification = mockVerificationEntity({ allVerified: true });

    tokenService.findCached.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([
      { claim: 'Token swap', passCondition: 'Pass if swap returns a quote' },
    ]);
    verificationService.findLatest.mockResolvedValue(cachedVerification);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());

    const result = await runPipeline('cached-addr', false);

    expect(result.cacheStatus).toBe('full_cache');
    expect(result.verificationResult).not.toBeNull();

    // No external API calls or queue enqueue should be made
    expect(tokenMetadataService.fetchToken).not.toHaveBeenCalled();
    expect(claimService.extractClaims).not.toHaveBeenCalled();
    expect(queueService.enqueueVerification).not.toHaveBeenCalled();
  });

  test('enqueues verification when claims are cached but not verified', async () => {
    const token = mockToken();
    const cachedVerification = mockVerificationEntity({ id: 7, allVerified: false });

    tokenService.findCached.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([
      { claim: 'Token swap', passCondition: 'Pass if swap returns a quote' },
    ]);
    verificationService.findLatest.mockResolvedValue(cachedVerification);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());
    verificationService.createRun.mockResolvedValue(mockVerificationEntity({ id: 8 }));

    const result = await runPipeline('claims-cached-addr', false);

    expect(result.cacheStatus).toBe('claims_cached');
    // Verification is enqueued, not completed synchronously
    expect(result.jobId).toBe('job-uuid-123');

    // Claim extraction should NOT run (claims are cached)
    expect(claimService.extractClaims).not.toHaveBeenCalled();

    // Verification should be enqueued, not run directly
    expect(queueService.enqueueVerification).toHaveBeenCalled();
  });

  test('runs extraction when token is cached but no claims exist', async () => {
    const token = mockToken();
    const twitterResult = mockTwitterResult();

    // Token cache hit
    tokenService.findCached.mockResolvedValue(token);

    // No existing claims → must extract
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    claimService.extractClaims.mockResolvedValue(twitterResult);
    verificationService.createRun.mockResolvedValue(mockVerificationEntity({ id: 99 }));

    const result = await runPipeline('token-cached-addr', false);

    expect(result.cacheStatus).toBe('token_cached');

    // Token should NOT be re-fetched
    expect(tokenMetadataService.fetchToken).not.toHaveBeenCalled();

    // Extraction + enqueue should run
    expect(claimService.extractClaims).toHaveBeenCalled();
    expect(queueService.enqueueVerification).toHaveBeenCalled();
  });

  // ============================
  // Job deduplication
  // ============================

  test('links job ID to verification row when a new job is created', async () => {
    const token = mockToken();

    tokenService.findCached.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([{ claim: 'Token swap', passCondition: 'Pass if swap works' }]);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());
    verificationService.findLatest.mockResolvedValue(null);
    verificationService.createRun.mockResolvedValue(mockVerificationEntity({ id: 10 }));
    queueService.enqueueVerification.mockResolvedValue({ jobId: 'new-job-id', created: true });

    await runPipeline('new-job-addr', false);

    // New job → link job ID to verification, do NOT delete the row
    expect(verificationService.setJobId).toHaveBeenCalledWith(10, 'new-job-id');
    expect(verificationService.deleteRun).not.toHaveBeenCalled();
  });

  test('deletes orphaned verification row when job is deduplicated', async () => {
    const token = mockToken();

    tokenService.findCached.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([{ claim: 'Token swap', passCondition: 'Pass if swap works' }]);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());
    verificationService.findLatest.mockResolvedValue(null);
    verificationService.createRun.mockResolvedValue(mockVerificationEntity({ id: 20 }));
    // Simulate dedup — queue returns an existing job, not a new one
    queueService.enqueueVerification.mockResolvedValue({ jobId: 'existing-job-id', created: false });

    const result = await runPipeline('dedup-addr', false);

    // Dedup → delete the orphaned verification row, do NOT link job ID
    expect(verificationService.deleteRun).toHaveBeenCalledWith(20);
    expect(verificationService.setJobId).not.toHaveBeenCalled();

    // Should still return the existing job ID so the frontend can poll it
    expect(result.jobId).toBe('existing-job-id');
  });

  // ============================
  // Force re-scan
  // ============================

  test('force re-scan re-enqueues verification even when fully cached', async () => {
    const token = mockToken();

    // Stage 1: token found in cache (force does NOT skip stages 1+2 cache)
    tokenService.findCached.mockResolvedValue(token);

    // Stage 2: claims cached on token
    claimService.findByToken.mockResolvedValue([
      { claim: 'Token swap', passCondition: 'Pass if swap returns a quote' },
    ]);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());
    verificationService.createRun.mockResolvedValue(mockVerificationEntity({ id: 55 }));

    const result = await runPipeline('force-addr', true);

    // Cache status reflects the stages 1+2 cache hits (force only affects stage 3)
    expect(result.cacheStatus).toBe('claims_cached');

    // Stages 1+2 still use cache — force only skips the "already verified" check
    expect(tokenService.findCached).toHaveBeenCalled();
    expect(tokenMetadataService.fetchToken).not.toHaveBeenCalled();
    expect(claimService.extractClaims).not.toHaveBeenCalled();

    // Stage 3: force skips the "already verified" check → always enqueues
    expect(queueService.enqueueVerification).toHaveBeenCalled();
  });

  // ============================
  // Early exits
  // ============================

  test('exits early when no claims are extracted', async () => {
    const token = mockToken();

    tokenMetadataService.fetchToken.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    claimService.extractClaims.mockResolvedValue({ profile: mockTwitterProfile(), claims: [] });

    const result = await runPipeline('no-claims-addr', false);

    expect(result.twitterResult).toEqual({ profile: mockTwitterProfile(), claims: [] });
    expect(result.verificationResult).toBeNull();

    // No verification should be enqueued
    expect(queueService.enqueueVerification).not.toHaveBeenCalled();
  });

  test('skips browser verification when token has no website', async () => {
    const token = mockToken({ website: undefined });
    const twitterResult = mockTwitterResult();

    tokenMetadataService.fetchToken.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    claimService.extractClaims.mockResolvedValue(twitterResult);

    const result = await runPipeline('no-website-addr', false);

    expect(result.twitterResult).toEqual(twitterResult);
    expect(result.verificationResult).toBeNull();

    // Claims were extracted, but verification was not enqueued (no website)
    expect(claimService.extractClaims).toHaveBeenCalled();
    expect(queueService.enqueueVerification).not.toHaveBeenCalled();
  });

  // ============================
  // Pipeline tracking (Valkey)
  // ============================

  test('sets and clears the pipeline tracking key in Valkey', async () => {
    const token = mockToken({ twitter: undefined });
    tokenMetadataService.fetchToken.mockResolvedValue(token);

    await runPipeline('track-addr', false);

    // Pipeline key should be set at the start
    expect(valkeyService.set).toHaveBeenCalledWith('pipeline:running:track-addr', true, 300);

    // Pipeline key should be deleted after completion
    expect(valkeyService.del).toHaveBeenCalledWith('pipeline:running:track-addr');
  });

  test('clears the pipeline tracking key even when an error occurs', async () => {
    tokenMetadataService.fetchToken.mockRejectedValue(new Error('API down'));

    await expect(runPipeline('error-addr', false)).rejects.toThrow('API down');

    // del() should still be called in the finally block
    expect(valkeyService.del).toHaveBeenCalledWith('pipeline:running:error-addr');
  });

  // ============================
  // Logging
  // ============================

  test('sends log messages during fresh extraction pipeline', async () => {
    const token = mockToken();
    const twitterResult = mockTwitterResult();

    tokenMetadataService.fetchToken.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    claimService.extractClaims.mockResolvedValue(twitterResult);
    verificationService.createRun.mockResolvedValue(mockVerificationEntity({ id: 1 }));

    await runPipeline('log-addr', false);

    // Collect all log messages sent during the run
    const logs = sendLog.mock.calls.map((call: [string]) => call[0]);

    // Stage 1: token fetch
    expect(logs).toContain('Preparing token data');
    expect(logs).toContain('Token data ready');

    // Stage 2: claim extraction result
    expect(logs.some((l) => l.includes('claims extracted'))).toBe(true);
  });

  test('sends no logs when claims are cached', async () => {
    const token = mockToken();
    const cachedClaims = mockTwitterResult().claims;

    tokenService.findCached.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue(cachedClaims);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());
    verificationService.findLatest.mockResolvedValue(null);
    verificationService.createRun.mockResolvedValue(mockVerificationEntity({ id: 1 }));

    await runPipeline('cached-addr', false);

    // No SSE logs when extraction isn't needed
    expect(sendLog).not.toHaveBeenCalled();
  });
});
