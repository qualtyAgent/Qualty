import { ClaimLane, ClaimPlatform } from '../../src/types/claim';
import { ExtractionStatus } from '../../src/types/token';
import { STICKY_VERIFIED_TOKEN_ADDRESS } from '../../src/types/verification';
import { toVerificationResult } from '../../src/verification/verification.converters';
import { ValkeyService } from '../../src/infrastructure/valkey/valkey.service';
import { ClaimService } from '../../src/claim/claim.service';
import { DiscordWebhookService } from '../../src/discord';
import { MonitorPersistenceService } from '../../src/monitor-infrastructure';
import { QueueService } from '../../src/queue/queue.service';
import { SprinterService } from '../../src/sprinter/sprinter.service';
import { TokenMetadataService } from '../../src/token/token-metadata.service';
import { TokenService } from '../../src/token/token.service';
import { VerificationPipelineService } from '../../src/verification-pipeline/verification-pipeline.service';
import { VerificationService } from '../../src/verification/verification.service';
import { SseContext } from '../../src/utils/sse-context';
import { SocialDataUnavailableError, TwitterAgentService } from '../../src/twitter-agent';
import {
  createMockClaimService,
  createMockDiscordWebhookService,
  createMockMonitorPersistenceService,
  createMockQueueService,
  createMockSprinterService,
  createMockTokenMetadataService,
  createMockTokenService,
  createMockTwitterAgentService,
  createMockVerificationService,
  mockToken,
  mockTwitterProfile,
  mockTwitterResult,
  mockVerificationWithVerdicts,
} from '../mocks/factories';

// Defined here instead of in factories.ts because ValkeyService is only
// used by the pipeline test and needs test-specific defaults (mockResolvedValue).
const createMockValkeyService = () =>
  ({
    set: jest.fn<Promise<void>, [string, unknown, number?]>().mockResolvedValue(undefined),
    del: jest.fn<Promise<void>, [string]>().mockResolvedValue(undefined),
    exists: jest.fn<Promise<boolean>, [string]>().mockResolvedValue(false),
    publish: jest.fn<Promise<void>, [string, unknown]>().mockResolvedValue(undefined),
    setNx: jest.fn<Promise<boolean>, [string, unknown, number]>().mockResolvedValue(true),
  }) as unknown as jest.Mocked<ValkeyService>;

// ====================================================================
// Tests
// ====================================================================

describe('VerificationPipelineService.run()', () => {
  // Shared mocks — reset before each test
  let tokenService: jest.Mocked<TokenService>;
  let tokenMetadataService: jest.Mocked<TokenMetadataService>;
  let twitterAgentService: jest.Mocked<TwitterAgentService>;
  let claimService: jest.Mocked<ClaimService>;
  let verificationService: jest.Mocked<VerificationService>;
  let queueService: jest.Mocked<QueueService>;
  let valkeyService: jest.Mocked<ValkeyService>;
  let sprinterService: jest.Mocked<SprinterService>;
  let monitorPersistenceService: jest.Mocked<MonitorPersistenceService>;
  let discordWebhookService: jest.Mocked<DiscordWebhookService>;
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
    twitterAgentService = createMockTwitterAgentService();
    claimService = createMockClaimService();
    verificationService = createMockVerificationService();
    queueService = createMockQueueService();
    valkeyService = createMockValkeyService();
    sprinterService = createMockSprinterService();
    monitorPersistenceService = createMockMonitorPersistenceService();
    discordWebhookService = createMockDiscordWebhookService() as jest.Mocked<DiscordWebhookService>;

    // Construct the service manually with mocked dependencies (no NestJS DI)
    pipeline = new VerificationPipelineService(
      tokenService,
      tokenMetadataService,
      twitterAgentService,
      claimService,
      verificationService,
      queueService,
      valkeyService,
      sprinterService,
      monitorPersistenceService,
      discordWebhookService,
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
    expect(twitterAgentService.analyze).not.toHaveBeenCalled();
    expect(queueService.enqueueVerification).not.toHaveBeenCalled();
  });

  test('exits early with token + domain check when no twitter is linked and sets no_twitter status', async () => {
    const token = mockToken({ twitter: undefined });
    tokenMetadataService.fetchToken.mockResolvedValue(token);

    const result = await runPipeline('no-twitter-addr', false);

    expect(result.tokenResult).toEqual(token);
    expect(result.domainCheckResult).not.toBeNull();
    expect(result.twitterResult).toBeNull();
    expect(result.verificationResult).toBeNull();

    // Should not attempt claim extraction or queue enqueue
    expect(twitterAgentService.analyze).not.toHaveBeenCalled();
    expect(queueService.enqueueVerification).not.toHaveBeenCalled();

    // Should persist the terminal extraction status
    expect(tokenService.updateExtractionStatus).toHaveBeenCalledWith('no-twitter-addr', ExtractionStatus.NoTwitter);
  });

  test('writes monitor row as no_claims when no twitter is linked (monitor-detected token)', async () => {
    // Prevents the monitor row from getting stuck at `in_queue` when a token is monitor-detected but its canonical
    // metadata has no twitter (e.g. IPFS metadata had a malformed twitter URL that the monitor filter saved as null).
    tokenMetadataService.fetchToken.mockResolvedValue(mockToken({ twitter: undefined }));
    monitorPersistenceService.updateStatus.mockResolvedValue(true);

    await runPipeline('no-twitter-monitor-addr', false);

    expect(monitorPersistenceService.updateStatus).toHaveBeenCalledWith('no-twitter-monitor-addr', 'no_claims');
    expect(valkeyService.publish).toHaveBeenCalledWith('monitor:broadcast', {
      type: 'status_change',
      address: 'no-twitter-monitor-addr',
      status: 'no_claims',
    });
  });

  test('does not publish on no-twitter exit when there is no monitor row (manual scan)', async () => {
    tokenMetadataService.fetchToken.mockResolvedValue(mockToken({ twitter: undefined }));
    monitorPersistenceService.updateStatus.mockResolvedValue(false);

    await runPipeline('no-twitter-manual-addr', false);

    const statusChanges = valkeyService.publish.mock.calls.filter(
      ([, msg]: [string, any]) => msg?.type === 'status_change',
    );
    expect(statusChanges).toHaveLength(0);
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
    twitterAgentService.analyze.mockResolvedValue(twitterResult);
    verificationService.createRun.mockResolvedValue(mockVerificationWithVerdicts({ id: 42 }));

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
    expect(tokenService.updateExtractionStatus).toHaveBeenCalledWith('fresh-addr', ExtractionStatus.Extracted);
    expect(verificationService.createRun).toHaveBeenCalled();
    expect(queueService.enqueueVerification).toHaveBeenCalled();
  });

  test('returns full cache when token + claims + verdicts all exist', async () => {
    const token = mockToken();
    const cachedVerification = mockVerificationWithVerdicts({ allVerified: true });

    tokenService.findCached.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([
      {
        claim: 'Token swap',
        passCondition: 'Pass if swap returns a quote',
        platform: ClaimPlatform.Web,
        lanes: ['ui'] as ClaimLane[],
      },
    ]);
    verificationService.findLatest.mockResolvedValue(cachedVerification);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());

    const result = await runPipeline('cached-addr', false);

    expect(result.cacheStatus).toBe('full_cache');
    expect(result.verificationResult).not.toBeNull();

    // No external API calls or queue enqueue should be made
    expect(tokenMetadataService.fetchToken).not.toHaveBeenCalled();
    expect(twitterAgentService.analyze).not.toHaveBeenCalled();
    expect(queueService.enqueueVerification).not.toHaveBeenCalled();
  });

  test('enqueues verification when claims are cached but prior run failed', async () => {
    const token = mockToken();
    const failedVerification = mockVerificationWithVerdicts({ id: 7, allVerified: false, failedAt: new Date() });

    tokenService.findCached.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([
      {
        claim: 'Token swap',
        passCondition: 'Pass if swap returns a quote',
        platform: ClaimPlatform.Web,
        lanes: ['ui'] as ClaimLane[],
      },
    ]);
    verificationService.findLatest.mockResolvedValue(failedVerification);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());
    verificationService.createRun.mockResolvedValue(mockVerificationWithVerdicts({ id: 8 }));

    const result = await runPipeline('claims-cached-addr', false);

    expect(result.cacheStatus).toBe('claims_cached');
    // Verification is enqueued, not completed synchronously
    expect(result.jobId).toBe('job-uuid-123');

    // Claim extraction should NOT run (claims are cached)
    expect(twitterAgentService.analyze).not.toHaveBeenCalled();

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
    twitterAgentService.analyze.mockResolvedValue(twitterResult);
    verificationService.createRun.mockResolvedValue(mockVerificationWithVerdicts({ id: 99 }));

    const result = await runPipeline('token-cached-addr', false);

    expect(result.cacheStatus).toBe('token_cached');

    // Token should NOT be re-fetched
    expect(tokenMetadataService.fetchToken).not.toHaveBeenCalled();

    // Extraction + enqueue should run
    expect(twitterAgentService.analyze).toHaveBeenCalled();
    expect(queueService.enqueueVerification).toHaveBeenCalled();
  });

  // ============================
  // Job deduplication
  // ============================

  test('links job ID to verification row when a new job is created', async () => {
    const token = mockToken();

    tokenService.findCached.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([
      {
        claim: 'Token swap',
        passCondition: 'Pass if swap works',
        platform: ClaimPlatform.Web,
        lanes: ['ui'] as ClaimLane[],
      },
    ]);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());
    verificationService.findLatest.mockResolvedValue(null);
    verificationService.createRun.mockResolvedValue(mockVerificationWithVerdicts({ id: 10 }));
    queueService.enqueueVerification.mockResolvedValue({ jobId: 'new-job-id', created: true });

    await runPipeline('new-job-addr', false);

    // New job → do NOT delete the row
    expect(verificationService.deleteRun).not.toHaveBeenCalled();
  });

  test('deletes orphaned verification row when job is deduplicated', async () => {
    const token = mockToken();

    tokenService.findCached.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([
      {
        claim: 'Token swap',
        passCondition: 'Pass if swap works',
        platform: ClaimPlatform.Web,
        lanes: ['ui'] as ClaimLane[],
      },
    ]);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());
    verificationService.findLatest.mockResolvedValue(null);
    verificationService.createRun.mockResolvedValue(mockVerificationWithVerdicts({ id: 20 }));
    // Simulate dedup — queue returns an existing job, not a new one
    queueService.enqueueVerification.mockResolvedValue({ jobId: 'existing-job-id', created: false });

    const result = await runPipeline('dedup-addr', false);

    // Dedup → delete the orphaned verification row
    expect(verificationService.deleteRun).toHaveBeenCalledWith(20);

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
      {
        claim: 'Token swap',
        passCondition: 'Pass if swap returns a quote',
        platform: ClaimPlatform.Web,
        lanes: ['ui'] as ClaimLane[],
      },
    ]);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());
    verificationService.createRun.mockResolvedValue(mockVerificationWithVerdicts({ id: 55 }));

    const result = await runPipeline('force-addr', true);

    // Cache status reflects the stages 1+2 cache hits (force only affects stage 3)
    expect(result.cacheStatus).toBe('claims_cached');

    // Stages 1+2 still use cache — force only skips the "already verified" check
    expect(tokenService.findCached).toHaveBeenCalled();
    expect(tokenMetadataService.fetchToken).not.toHaveBeenCalled();
    expect(twitterAgentService.analyze).not.toHaveBeenCalled();

    // Stage 3: force skips the "already verified" check → always enqueues
    expect(queueService.enqueueVerification).toHaveBeenCalled();
  });

  // ============================
  // Early exits
  // ============================

  test('exits early when no claims are extracted, saves profile and sets no_claims status', async () => {
    const token = mockToken();

    tokenMetadataService.fetchToken.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockResolvedValue({ profile: mockTwitterProfile(), claims: [] });

    const result = await runPipeline('no-claims-addr', false);

    expect(result.twitterResult).toEqual({ profile: mockTwitterProfile(), claims: [] });
    expect(result.verificationResult).toBeNull();

    // No verification should be enqueued
    expect(queueService.enqueueVerification).not.toHaveBeenCalled();

    // Twitter profile should be saved for cache reconstruction
    expect(tokenService.updateTwitterProfile).toHaveBeenCalledWith('no-claims-addr', mockTwitterProfile());
    // Extraction status should be set
    expect(tokenService.updateExtractionStatus).toHaveBeenCalledWith('no-claims-addr', ExtractionStatus.NoClaims);
    // Monitor row shadow must be written in the pipeline itself (was previously derived from the HTTP response in the
    // trade-watcher, which dropped the update when the monitor's axios timeout fired and retried into the
    // pipeline-running lock). Not transactional with extraction_status — see the write-order comment in
    // verification-pipeline.service.ts for the partial-failure recovery.
    expect(monitorPersistenceService.updateStatus).toHaveBeenCalledWith('no-claims-addr', 'no_claims');
  });

  test('publishes status_change WS message when the monitor row was updated to no_claims', async () => {
    tokenMetadataService.fetchToken.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockResolvedValue({ profile: mockTwitterProfile(), claims: [] });
    monitorPersistenceService.updateStatus.mockResolvedValue(true); // pretend the row existed

    await runPipeline('no-claims-monitor-addr', false);

    expect(valkeyService.publish).toHaveBeenCalledWith('monitor:broadcast', {
      type: 'status_change',
      address: 'no-claims-monitor-addr',
      status: 'no_claims',
    });
  });

  test('does not publish status_change when there is no monitor row (manual scan)', async () => {
    tokenMetadataService.fetchToken.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockResolvedValue({ profile: mockTwitterProfile(), claims: [] });
    monitorPersistenceService.updateStatus.mockResolvedValue(false); // no row exists

    await runPipeline('no-claims-manual-addr', false);

    const statusChanges = valkeyService.publish.mock.calls.filter(
      ([, msg]: [string, any]) => msg?.type === 'status_change',
    );
    expect(statusChanges).toHaveLength(0);
  });

  test('does not set extractionStatus when twitter agent fails (returns null)', async () => {
    const token = mockToken();

    tokenMetadataService.fetchToken.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockResolvedValue(null);

    const result = await runPipeline('agent-fail-addr', false);

    expect(result.twitterResult).toBeNull();
    expect(result.verificationResult).toBeNull();

    // Should NOT cache the failure — extractionStatus stays null for retry
    expect(tokenService.updateExtractionStatus).not.toHaveBeenCalled();
    expect(tokenService.updateTwitterProfile).not.toHaveBeenCalled();
  });

  test('marks monitor row as failed when twitter agent returns null (transient error)', async () => {
    // Prevents the monitor row from getting stuck at `in_queue` when the analyzer
    // returns null (transient network/LLM error). Failed → InQueue is a valid
    // manual-retry transition, so this preserves the existing "allow retry" intent
    // while making the broken state visible in the monitor UI.
    tokenMetadataService.fetchToken.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockResolvedValue(null);
    monitorPersistenceService.updateStatus.mockResolvedValue(true);

    await runPipeline('agent-fail-monitor-addr', false);

    expect(monitorPersistenceService.updateStatus).toHaveBeenCalledWith('agent-fail-monitor-addr', 'failed');
    expect(valkeyService.publish).toHaveBeenCalledWith('monitor:broadcast', {
      type: 'status_change',
      address: 'agent-fail-monitor-addr',
      status: 'failed',
    });
  });

  test('does not publish on analyzer-null exit when there is no monitor row (manual scan)', async () => {
    tokenMetadataService.fetchToken.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockResolvedValue(null);
    monitorPersistenceService.updateStatus.mockResolvedValue(false);

    await runPipeline('agent-fail-manual-addr', false);

    const statusChanges = valkeyService.publish.mock.calls.filter(
      ([, msg]: [string, any]) => msg?.type === 'status_change',
    );
    expect(statusChanges).toHaveLength(0);
  });

  test('returns status:service_error when SocialData throws SocialDataUnavailableError', async () => {
    tokenMetadataService.fetchToken.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockRejectedValue(new SocialDataUnavailableError());

    const result = await runPipeline('socialdata-down-addr', false);

    expect(result.status).toBe('service_error');
    expect(result.twitterResult).toBeNull();
    expect(result.verificationResult).toBeNull();
    expect(tokenService.updateExtractionStatus).not.toHaveBeenCalled();
    expect(tokenService.updateTwitterProfile).not.toHaveBeenCalled();
    expect(queueService.enqueueVerification).not.toHaveBeenCalled();
  });

  test('refreshes the SocialData outage indicator (read by the public API) on every 402', async () => {
    tokenMetadataService.fetchToken.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockRejectedValue(new SocialDataUnavailableError());

    await runPipeline('addr1', false);
    await runPipeline('addr2', false);

    // Both runs must refresh the indicator (TTL 300s) - this is the signal the
    // public API reads to surface service_error to non-SSE consumers (extension).
    const outageSets = valkeyService.set.mock.calls.filter(([key]) => key === 'socialdata:outage-active');
    expect(outageSets).toHaveLength(2);
    expect(outageSets[0]).toEqual(['socialdata:outage-active', '1', 300]);
  });

  test('fires Discord alert only on a fresh incident (continuation within outage window is skipped)', async () => {
    tokenMetadataService.fetchToken.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockRejectedValue(new SocialDataUnavailableError());

    // Simulate realistic Valkey state: the first 402 sees no outage indicator,
    // sets it, and fires the alert. The second 402 sees the indicator set by
    // the first run (continuation) and skips both setNx and the alert.
    let outageActive = false;
    valkeyService.exists.mockImplementation((key: string) =>
      Promise.resolve(key === 'socialdata:outage-active' && outageActive),
    );
    valkeyService.set.mockImplementation((key: string) => {
      if (key === 'socialdata:outage-active') outageActive = true;
      return Promise.resolve(undefined);
    });

    await runPipeline('addr-1', false);
    await runPipeline('addr-2', false);

    // Only the first run reaches setNx (second short-circuits at wasActive=true).
    expect(valkeyService.setNx).toHaveBeenCalledTimes(1);
    expect(valkeyService.setNx).toHaveBeenCalledWith('alert:socialdata-down', '1', 300);
    expect(discordWebhookService.sendServiceAlert).toHaveBeenCalledTimes(1);
  });

  test('a second fresh incident (after the indicator decays) fires a new alert', async () => {
    tokenMetadataService.fetchToken.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockRejectedValue(new SocialDataUnavailableError());

    let outageActive = false;
    valkeyService.exists.mockImplementation((key: string) =>
      Promise.resolve(key === 'socialdata:outage-active' && outageActive),
    );
    valkeyService.set.mockImplementation((key: string) => {
      if (key === 'socialdata:outage-active') outageActive = true;
      return Promise.resolve(undefined);
    });

    await runPipeline('addr-1', false);
    // Indicator decays between incidents
    outageActive = false;
    await runPipeline('addr-2', false);

    // Each fresh incident gets its own alert.
    expect(discordWebhookService.sendServiceAlert).toHaveBeenCalledTimes(2);
  });

  test('handles cross-replica race: peer set the indicator after our short-circuit check', async () => {
    tokenMetadataService.fetchToken.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockRejectedValue(new SocialDataUnavailableError());

    // First `exists` call (pipeline short-circuit) sees indicator unset, so the pipeline continues.
    // By the time `recordServiceOutage` reads the indicator, a peer replica has set it - so wasActive=true
    // and we skip alerting to avoid a duplicate notification. This exercises the `if (wasActive) return` branch.
    let socialdataExistsCallCount = 0;
    valkeyService.exists.mockImplementation((key: string) => {
      if (key !== 'socialdata:outage-active') return Promise.resolve(false);
      socialdataExistsCallCount++;
      return Promise.resolve(socialdataExistsCallCount > 1);
    });

    const result = await runPipeline('addr', false);

    expect(result.status).toBe('service_error');
    // wasActive=true short-circuits before setNx and the Discord call.
    expect(valkeyService.setNx).not.toHaveBeenCalled();
    expect(discordWebhookService.sendServiceAlert).not.toHaveBeenCalled();
  });

  test('catch handles non-Error throws (e.g. a raw string thrown from Valkey)', async () => {
    tokenMetadataService.fetchToken.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockRejectedValue(new SocialDataUnavailableError());

    // Throwing a non-Error from inside `recordServiceOutage` exercises the `String(err)` branch of the catch.
    valkeyService.set.mockImplementation((key: string) => {
      if (key === 'socialdata:outage-active') throw 'valkey-string-error';
      return Promise.resolve(undefined);
    });

    const result = await runPipeline('addr', false);

    expect(result.status).toBe('service_error');
    expect(discordWebhookService.sendServiceAlert).not.toHaveBeenCalled();
  });

  test('swallows Valkey errors during recordServiceOutage and still returns service_error', async () => {
    tokenMetadataService.fetchToken.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockRejectedValue(new SocialDataUnavailableError());

    // Surface a Valkey failure inside recordServiceOutage. The catch only protects the body of
    // recordServiceOutage, not the short-circuit at the top of stage 2, so we throw on `set`
    // (called by recordServiceOutage only) rather than `exists` (also called by the short-circuit).
    valkeyService.set.mockImplementation((key: string) => {
      if (key === 'socialdata:outage-active') throw new Error('valkey down');
      return Promise.resolve(undefined);
    });

    const result = await runPipeline('addr', false);

    expect(result.status).toBe('service_error');
    // Alert path short-circuits because the indicator check threw before reaching setNx/sendServiceAlert.
    expect(discordWebhookService.sendServiceAlert).not.toHaveBeenCalled();
  });

  test('cross-replica race: setNx losing replica does not fire alert even on a fresh incident', async () => {
    tokenMetadataService.fetchToken.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockRejectedValue(new SocialDataUnavailableError());

    valkeyService.exists.mockResolvedValue(false);
    valkeyService.setNx.mockResolvedValue(false);

    await runPipeline('addr', false);

    expect(valkeyService.setNx).toHaveBeenCalledWith('alert:socialdata-down', '1', 300);
    expect(discordWebhookService.sendServiceAlert).not.toHaveBeenCalled();
  });

  test('short-circuits to service_error when outage indicator is set (no upstream call)', async () => {
    tokenMetadataService.fetchToken.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    // Indicator is live from a prior 402; pipeline-running lock is NOT held.
    valkeyService.exists.mockImplementation((key: string) => Promise.resolve(key === 'socialdata:outage-active'));

    const result = await runPipeline('addr', false);

    expect(result.status).toBe('service_error');
    expect(twitterAgentService.analyze).not.toHaveBeenCalled();
    expect(discordWebhookService.sendServiceAlert).not.toHaveBeenCalled();
    // Indicator must NOT be refreshed on short-circuit; let TTL decay so the
    // upstream gets probed again at expiry.
    const outageRefreshes = valkeyService.set.mock.calls.filter(([key]) => key === 'socialdata:outage-active');
    expect(outageRefreshes).toHaveLength(0);
  });

  test('marks monitor row as service_error + publishes WS when SocialData throws (monitor-detected token)', async () => {
    tokenMetadataService.fetchToken.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockRejectedValue(new SocialDataUnavailableError());
    monitorPersistenceService.updateStatus.mockResolvedValue(true); // monitor row exists

    await runPipeline('service-error-monitor-addr', false);

    expect(monitorPersistenceService.updateStatus).toHaveBeenCalledWith('service-error-monitor-addr', 'service_error');
    expect(valkeyService.publish).toHaveBeenCalledWith('monitor:broadcast', {
      type: 'status_change',
      address: 'service-error-monitor-addr',
      status: 'service_error',
    });
  });

  test('does not publish status_change on service_error when there is no monitor row (manual scan)', async () => {
    tokenMetadataService.fetchToken.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockRejectedValue(new SocialDataUnavailableError());
    monitorPersistenceService.updateStatus.mockResolvedValue(false); // no monitor row

    await runPipeline('service-error-manual-addr', false);

    const statusChanges = valkeyService.publish.mock.calls.filter(
      ([, msg]: [string, any]) => msg?.type === 'status_change',
    );
    expect(statusChanges).toHaveLength(0);
  });

  test('marks monitor row as service_error on circuit-breaker short-circuit path', async () => {
    tokenMetadataService.fetchToken.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    valkeyService.exists.mockImplementation((key: string) => Promise.resolve(key === 'socialdata:outage-active'));
    monitorPersistenceService.updateStatus.mockResolvedValue(true);

    await runPipeline('cb-monitor-addr', false);

    expect(twitterAgentService.analyze).not.toHaveBeenCalled();
    expect(monitorPersistenceService.updateStatus).toHaveBeenCalledWith('cb-monitor-addr', 'service_error');
    expect(valkeyService.publish).toHaveBeenCalledWith('monitor:broadcast', {
      type: 'status_change',
      address: 'cb-monitor-addr',
      status: 'service_error',
    });
  });

  test('rethrows non-SocialDataUnavailableError errors from twitter agent', async () => {
    tokenMetadataService.fetchToken.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockRejectedValue(new Error('unexpected boom'));

    await expect(runPipeline('boom-addr', false)).rejects.toThrow('unexpected boom');
    expect(discordWebhookService.sendServiceAlert).not.toHaveBeenCalled();
  });

  test('skips browser verification when token has no website', async () => {
    const token = mockToken({ website: undefined });
    const twitterResult = mockTwitterResult();

    tokenMetadataService.fetchToken.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockResolvedValue(twitterResult);

    const result = await runPipeline('no-website-addr', false);

    expect(result.twitterResult).toEqual(twitterResult);
    expect(result.verificationResult).toBeNull();

    // Claims were extracted, but verification was not enqueued (no website)
    expect(twitterAgentService.analyze).toHaveBeenCalled();
    expect(queueService.enqueueVerification).not.toHaveBeenCalled();
  });

  // ============================
  // Pipeline tracking (Valkey)
  // ============================

  test('returns partial result when pipeline is already running (Valkey lock)', async () => {
    const token = mockToken({ website: 'https://testtoken.com' });
    valkeyService.exists.mockResolvedValue(true);
    tokenService.findCached.mockResolvedValue(token);

    const result = await runPipeline('dup-addr', false);

    // Should return a partial result with cached token + domain check
    expect(result.tokenResult).toEqual(token);
    expect(result.domainCheckResult).not.toBeNull();
    expect(result.twitterResult).toBeNull();
    expect(result.verificationResult).toBeNull();
    expect(result.cacheStatus).toBe('fresh');

    // Should NOT run any pipeline stages or touch Valkey set/del
    expect(tokenMetadataService.fetchToken).not.toHaveBeenCalled();
    expect(twitterAgentService.analyze).not.toHaveBeenCalled();
    expect(queueService.enqueueVerification).not.toHaveBeenCalled();
    expect(valkeyService.set).not.toHaveBeenCalled();
    expect(valkeyService.del).not.toHaveBeenCalled();
  });

  test('returns minimal result when pipeline is running and no token cached', async () => {
    valkeyService.exists.mockResolvedValue(true);
    tokenService.findCached.mockResolvedValue(null);

    const result = await runPipeline('dup-no-token-addr', false);

    expect(result.tokenResult).toBeUndefined();
    expect(result.domainCheckResult).toBeNull();
    expect(result.twitterResult).toBeNull();
    expect(result.verificationResult).toBeNull();
    expect(result.cacheStatus).toBe('fresh');
  });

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
    twitterAgentService.analyze.mockResolvedValue(twitterResult);
    verificationService.createRun.mockResolvedValue(mockVerificationWithVerdicts({ id: 1 }));

    await runPipeline('log-addr', false);

    // Collect all log messages sent during the run
    const logs = sendLog.mock.calls.map((call: [string]) => call[0]);

    // Stage 1: token fetch
    expect(logs).toContain('Extracting token data');
    expect(logs).toContain('Token data extracted');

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
    verificationService.createRun.mockResolvedValue(mockVerificationWithVerdicts({ id: 1 }));

    await runPipeline('cached-addr', false);

    // No SSE logs when extraction isn't needed
    expect(sendLog).not.toHaveBeenCalled();
  });

  // ============================
  // enrichWithBestVerdicts coverage
  // ============================

  test('uses enriched verdicts for the sticky token', async () => {
    const token = mockToken();
    const cachedVerification = mockVerificationWithVerdicts({ allVerified: true });

    tokenService.findCached.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([
      {
        claim: 'Token swap',
        passCondition: 'Pass if swap returns a quote',
        platform: ClaimPlatform.Web,
        lanes: ['ui'] as ClaimLane[],
      },
    ]);
    verificationService.findLatest.mockResolvedValue(cachedVerification);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());

    // enrichWithBestVerdicts returns enriched verdicts for the sticky token
    const bestVerdicts = [
      {
        claim: 'Token swap',
        status: 'verified' as const,
        evidence: 'Works from a prior run',
        reasonCode: 'REAL_OUTPUT_OBSERVED' as const,
        confidence: 0.9,
      },
    ];
    claimService.enrichWithBestVerdicts.mockResolvedValue(bestVerdicts);

    const result = await runPipeline(STICKY_VERIFIED_TOKEN_ADDRESS, false);

    // The result should use the enriched verdicts
    expect(result.verificationResult!.verdicts).toBe(bestVerdicts);
    expect(claimService.enrichWithBestVerdicts).toHaveBeenCalled();
  });

  test('keeps latest run verdicts for non-sticky tokens', async () => {
    const token = mockToken();
    const cachedVerification = mockVerificationWithVerdicts({ allVerified: true });
    const sameRunVerdicts = toVerificationResult(cachedVerification)!.verdicts;

    tokenService.findCached.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([
      {
        claim: 'Token swap',
        passCondition: 'Pass if swap returns a quote',
        platform: ClaimPlatform.Web,
        lanes: ['ui'] as ClaimLane[],
      },
    ]);
    verificationService.findLatest.mockResolvedValue(cachedVerification);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());

    // Default mock returns verdicts unchanged (non-sticky behavior)
    const result = await runPipeline('non-sticky-token-addr', false);

    expect(result.verificationResult!.verdicts).toEqual(sameRunVerdicts);
  });

  test('keeps latest run verdicts for sticky token when enrichment returns them unchanged', async () => {
    const token = mockToken();
    const cachedVerification = mockVerificationWithVerdicts({ allVerified: true });
    const sameRunVerdicts = toVerificationResult(cachedVerification)!.verdicts;

    tokenService.findCached.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([
      {
        claim: 'Token swap',
        passCondition: 'Pass if swap returns a quote',
        platform: ClaimPlatform.Web,
        lanes: ['ui'] as ClaimLane[],
      },
    ]);
    verificationService.findLatest.mockResolvedValue(cachedVerification);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());
    // enrichWithBestVerdicts returns the same verdicts (empty best → fallback)
    claimService.enrichWithBestVerdicts.mockResolvedValue(sameRunVerdicts);

    const result = await runPipeline(STICKY_VERIFIED_TOKEN_ADDRESS, false);

    expect(result.verificationResult!.verdicts).toEqual(sameRunVerdicts);
    expect(claimService.enrichWithBestVerdicts).toHaveBeenCalled();
  });

  // ============================
  // Existing jobId (non-force) coverage
  // ============================

  test('returns existing jobId when verification has active job (not force)', async () => {
    const token = mockToken();
    // Verification exists with a jobId but NOT all claims verified
    const existingVerification = mockVerificationWithVerdicts({ id: 30, jobId: 'existing-queue-job' });

    tokenService.findCached.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([
      {
        claim: 'Token swap',
        passCondition: 'Pass if swap returns a quote',
        platform: ClaimPlatform.Web,
        lanes: ['ui'] as ClaimLane[],
      },
    ]);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());
    verificationService.findLatest.mockResolvedValue(existingVerification);

    const result = await runPipeline('existing-job-addr', false);

    // Should return the existing job ID without creating a new one
    expect(result.jobId).toBe('existing-queue-job');
    expect(result.verificationResult).toBeNull();
    expect(queueService.enqueueVerification).not.toHaveBeenCalled();
    expect(verificationService.createRun).not.toHaveBeenCalled();
  });

  // ============================
  // Failed verification recovery
  // ============================

  test('re-enqueues when latest verification has failedAt (not force)', async () => {
    const token = mockToken();
    // Latest verification permanently failed — has jobId + failedAt
    const failedVerification = mockVerificationWithVerdicts({
      id: 99,
      jobId: 'dead-job-id',
      failedAt: new Date('2026-01-01'),
    });

    tokenService.findCached.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([
      {
        claim: 'Token swap',
        passCondition: 'Pass if swap returns a quote',
        platform: ClaimPlatform.Web,
        lanes: ['ui'] as ClaimLane[],
      },
    ]);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());
    verificationService.findLatest.mockResolvedValue(failedVerification);
    verificationService.createRun.mockResolvedValue(mockVerificationWithVerdicts({ id: 100 }));

    const result = await runPipeline('failed-addr', false);

    // Should ignore the dead job and create a new verification + enqueue
    expect(result.jobId).toBe('job-uuid-123');
    expect(queueService.enqueueVerification).toHaveBeenCalled();
    expect(verificationService.createRun).toHaveBeenCalled();
  });

  // ============================
  // Singular claim message
  // ============================

  test('sends singular "claim" message when exactly 1 claim extracted', async () => {
    const token = mockToken();
    const singleClaimResult = mockTwitterResult({
      claims: [
        { claim: 'Only claim', passCondition: 'Pass', platform: ClaimPlatform.Web, lanes: ['ui'] as ClaimLane[] },
      ],
    });

    tokenMetadataService.fetchToken.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockResolvedValue(singleClaimResult);
    verificationService.createRun.mockResolvedValue(mockVerificationWithVerdicts({ id: 1 }));

    await runPipeline('single-claim-addr', false);

    const logs = sendLog.mock.calls.map((call: [string]) => call[0]);
    expect(logs).toContain('1 claim extracted');
  });

  // ============================
  // Monitor-triggered sprinter fan-out
  // ============================

  test('fires sprinter in parallel when triggerSprinter is true', async () => {
    const token = mockToken();
    tokenMetadataService.fetchToken.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockResolvedValue(mockTwitterResult());
    verificationService.createRun.mockResolvedValue(mockVerificationWithVerdicts({ id: 1 }));

    await SseContext.getInstance().run(sendLog, () => pipeline.run('monitor-addr', false, false, true));

    expect(sprinterService.run).toHaveBeenCalledWith('monitor-addr', false);
  });

  test('forwards force=true to the sprinter so forced monitor rescans bypass the crawl cache', async () => {
    const token = mockToken();
    tokenService.findCached.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([
      {
        claim: 'Token swap',
        passCondition: 'Pass if swap returns a quote',
        platform: ClaimPlatform.Web,
        lanes: ['ui'] as ClaimLane[],
      },
    ]);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());
    verificationService.createRun.mockResolvedValue(mockVerificationWithVerdicts({ id: 11 }));

    await SseContext.getInstance().run(sendLog, () => pipeline.run('forced-monitor-addr', true, true, true));

    // force=true on the pipeline must propagate into sprinter.run so the
    // Sprinter cache is bypassed and Discord shows a fresh crawl, not stale data.
    expect(sprinterService.run).toHaveBeenCalledWith('forced-monitor-addr', true);
  });

  test('does not fire sprinter when triggerSprinter is false', async () => {
    const token = mockToken();
    tokenMetadataService.fetchToken.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockResolvedValue(mockTwitterResult());
    verificationService.createRun.mockResolvedValue(mockVerificationWithVerdicts({ id: 2 }));

    await runPipeline('user-addr', false);

    expect(sprinterService.run).not.toHaveBeenCalled();
  });

  test('does not fire sprinter when triggerSprinter is true but token has no website', async () => {
    const token = mockToken({ website: undefined, twitter: 'handle' });
    tokenMetadataService.fetchToken.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockResolvedValue(mockTwitterResult());

    await SseContext.getInstance().run(sendLog, () => pipeline.run('no-site-addr', false, false, true));

    expect(sprinterService.run).not.toHaveBeenCalled();
  });

  test('sprinter is decoupled from notifyDiscord (Discord notify alone does not trigger sprinter)', async () => {
    const token = mockToken();
    tokenMetadataService.fetchToken.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockResolvedValue(mockTwitterResult());
    verificationService.createRun.mockResolvedValue(mockVerificationWithVerdicts({ id: 4 }));

    await SseContext.getInstance().run(sendLog, () => pipeline.run('discord-only-addr', false, true, false));

    expect(sprinterService.run).not.toHaveBeenCalled();
  });

  test('sprinter failure does not propagate — pipeline still returns normally', async () => {
    const token = mockToken();
    tokenMetadataService.fetchToken.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockResolvedValue(mockTwitterResult());
    verificationService.createRun.mockResolvedValue(mockVerificationWithVerdicts({ id: 3 }));
    sprinterService.run.mockRejectedValue(new Error('sprinter boom'));

    // Must not throw despite sprinter failure
    const result = await SseContext.getInstance().run(sendLog, () => pipeline.run('boom-addr', false, false, true));

    expect(result.jobId).toBe('job-uuid-123');
    expect(sprinterService.run).toHaveBeenCalled();
  });

  test('sprinter failure with a non-Error rejection value is stringified and swallowed', async () => {
    const token = mockToken();
    tokenMetadataService.fetchToken.mockResolvedValue(token);
    claimService.findByToken.mockResolvedValue([]);
    verificationService.findLatest.mockResolvedValue(null);
    twitterAgentService.analyze.mockResolvedValue(mockTwitterResult());
    verificationService.createRun.mockResolvedValue(mockVerificationWithVerdicts({ id: 5 }));
    // Reject with a non-Error so the `String(err)` fallback in the `.catch` is
    // exercised (covers the ternary's else branch).
    sprinterService.run.mockRejectedValue('plain-string-failure');

    const result = await SseContext.getInstance().run(sendLog, () =>
      pipeline.run('non-error-boom-addr', false, false, true),
    );

    expect(result.jobId).toBe('job-uuid-123');
    expect(sprinterService.run).toHaveBeenCalled();
  });
});

// ====================================================================
// VerificationPipelineService.getStatus()
// ====================================================================

describe('VerificationPipelineService.getStatus()', () => {
  let tokenService: jest.Mocked<TokenService>;
  let claimService: jest.Mocked<ClaimService>;
  let verificationService: jest.Mocked<VerificationService>;
  let valkeyService: jest.Mocked<ValkeyService>;
  let pipeline: VerificationPipelineService;

  beforeEach(() => {
    tokenService = createMockTokenService();
    claimService = createMockClaimService();
    verificationService = createMockVerificationService();
    valkeyService = createMockValkeyService();

    pipeline = new VerificationPipelineService(
      tokenService,
      createMockTokenMetadataService(),
      createMockTwitterAgentService(),
      claimService,
      verificationService,
      createMockQueueService(),
      valkeyService,
      createMockSprinterService(),
      createMockMonitorPersistenceService(),
      createMockDiscordWebhookService() as jest.Mocked<DiscordWebhookService>,
    );
  });

  test('returns "processing" when pipeline is running (Valkey key exists)', async () => {
    valkeyService.exists.mockResolvedValue(true);

    const result = await pipeline.getStatus('addr123');

    expect(result.status).toBe('processing');
  });

  test('returns "not_found" when no token exists', async () => {
    tokenService.findCached.mockResolvedValue(null);

    const result = await pipeline.getStatus('missing-addr');

    expect(result.status).toBe('not_found');
    expect(result.tokenResult).toBeUndefined();
  });

  test('returns "not_found" with token when token exists but extractionStatus is null', async () => {
    tokenService.findCached.mockResolvedValue(mockToken());

    const result = await pipeline.getStatus('no-claims-addr');

    expect(result.status).toBe('not_found');
    expect(result.tokenResult).not.toBeUndefined();
    expect(result.domainCheckResult).not.toBeUndefined();
  });

  test('returns "not_found" with token + claims when no verification run exists', async () => {
    tokenService.findCached.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([
      { claim: 'Test', passCondition: 'Pass', platform: ClaimPlatform.Web, lanes: ['ui'] as ClaimLane[] },
    ]);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());
    verificationService.findLatestNonFailed.mockResolvedValue(null);

    const result = await pipeline.getStatus('no-verification-addr');

    expect(result.status).toBe('not_found');
    expect(result.claims).toHaveLength(1);
    expect(result.twitterResult).not.toBeNull();
  });

  test('falls back to last successful verification when latest run failed', async () => {
    tokenService.findCached.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([
      { claim: 'Test', passCondition: 'Pass', platform: ClaimPlatform.Web, lanes: ['ui'] as ClaimLane[] },
    ]);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());
    // findLatestNonFailed skips the failed run and returns the previous successful one
    verificationService.findLatestNonFailed.mockResolvedValue(mockVerificationWithVerdicts({ allVerified: true }));

    const result = await pipeline.getStatus('failed-with-history-addr');

    // User sees the last successful results, not "not_found"
    expect(result.status).toBe('completed');
    expect(result.verificationResult).not.toBeNull();
    expect(result.cacheStatus).toBe('full_cache');
  });

  test('returns "not_found" when all verification runs have failed (no successful history)', async () => {
    tokenService.findCached.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([
      { claim: 'Test', passCondition: 'Pass', platform: ClaimPlatform.Web, lanes: ['ui'] as ClaimLane[] },
    ]);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());
    // No non-failed verifications exist at all
    verificationService.findLatestNonFailed.mockResolvedValue(null);

    const result = await pipeline.getStatus('all-failed-addr');

    expect(result.status).toBe('not_found');
    expect(result.claims).toHaveLength(1);
  });

  test('returns "queued" when verification has jobId but not all claims verified', async () => {
    tokenService.findCached.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([
      { claim: 'Test', passCondition: 'Pass', platform: ClaimPlatform.Web, lanes: ['ui'] as ClaimLane[] },
    ]);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());
    verificationService.findLatestNonFailed.mockResolvedValue(
      mockVerificationWithVerdicts({ id: 10, jobId: 'queue-job-id' }),
    );

    const result = await pipeline.getStatus('queued-addr');

    expect(result.status).toBe('queued');
    expect(result.jobId).toBe('queue-job-id');
  });

  test('returns "completed" with enriched verdicts when all claims verified', async () => {
    tokenService.findCached.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([
      { claim: 'Test', passCondition: 'Pass', platform: ClaimPlatform.Web, lanes: ['ui'] as ClaimLane[] },
    ]);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());
    verificationService.findLatestNonFailed.mockResolvedValue(mockVerificationWithVerdicts({ allVerified: true }));

    const result = await pipeline.getStatus('completed-addr');

    expect(result.status).toBe('completed');
    expect(result.verificationResult).not.toBeNull();
    expect(result.cacheStatus).toBe('full_cache');
  });

  test('returns null domainCheckResult when token has no website', async () => {
    tokenService.findCached.mockResolvedValue(mockToken({ website: undefined }));

    const result = await pipeline.getStatus('no-website-addr');

    expect(result.domainCheckResult).toBeNull();
  });

  test('includes domainCheckResult when token has a website', async () => {
    tokenService.findCached.mockResolvedValue(mockToken({ website: 'https://testtoken.com' }));

    const result = await pipeline.getStatus('domain-addr');

    expect(result.domainCheckResult).not.toBeUndefined();
  });

  test('includes twitterResult when claims and profile exist', async () => {
    tokenService.findCached.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([
      { claim: 'Test', passCondition: 'Pass', platform: ClaimPlatform.Web, lanes: ['ui'] as ClaimLane[] },
    ]);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());
    verificationService.findLatestNonFailed.mockResolvedValue(null);

    const result = await pipeline.getStatus('twitter-addr');

    expect(result.twitterResult).not.toBeNull();
    expect(result.twitterResult!.profile.handle).toBe('testtoken');
  });

  test('sets twitterResult to null when no twitter profile cached', async () => {
    tokenService.findCached.mockResolvedValue(mockToken());
    claimService.findByToken.mockResolvedValue([
      { claim: 'Test', passCondition: 'Pass', platform: ClaimPlatform.Web, lanes: ['ui'] as ClaimLane[] },
    ]);
    tokenService.getTwitterProfile.mockResolvedValue(null);
    verificationService.findLatestNonFailed.mockResolvedValue(null);

    const result = await pipeline.getStatus('no-twitter-addr');

    expect(result.twitterResult).toBeNull();
  });

  // ============================
  // extractionStatus handling
  // ============================

  test('returns "no_claims" when extractionStatus is no_twitter', async () => {
    tokenService.findCached.mockResolvedValue(mockToken({ extractionStatus: ExtractionStatus.NoTwitter }));

    const result = await pipeline.getStatus('no-twitter-status-addr');

    expect(result.status).toBe('no_claims');
    expect(result.tokenResult).not.toBeUndefined();
    expect(result.twitterResult).toBeNull();
  });

  test('returns "no_claims" with twitter profile when extractionStatus is no_claims', async () => {
    tokenService.findCached.mockResolvedValue(mockToken({ extractionStatus: ExtractionStatus.NoClaims }));
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());

    const result = await pipeline.getStatus('no-claims-status-addr');

    expect(result.status).toBe('no_claims');
    expect(result.twitterResult).not.toBeNull();
    expect(result.twitterResult!.claims).toEqual([]);
    expect(result.twitterResult!.profile.handle).toBe('testtoken');
  });

  test('drift tolerance: returns "not_found" when extractionStatus is no_claims but twitter profile missing', async () => {
    tokenService.findCached.mockResolvedValue(mockToken({ extractionStatus: ExtractionStatus.NoClaims }));
    tokenService.getTwitterProfile.mockResolvedValue(null);

    const result = await pipeline.getStatus('drift-no-profile-addr');

    expect(result.status).toBe('not_found');
  });

  test('drift tolerance: proceeds with claims flow when claims exist but extractionStatus is null', async () => {
    tokenService.findCached.mockResolvedValue(mockToken({ extractionStatus: undefined }));
    claimService.findByToken.mockResolvedValue([
      { claim: 'Test', passCondition: 'Pass', platform: ClaimPlatform.Web, lanes: ['ui'] as ClaimLane[] },
    ]);
    tokenService.getTwitterProfile.mockResolvedValue(mockTwitterProfile());
    verificationService.findLatestNonFailed.mockResolvedValue(null);

    const result = await pipeline.getStatus('drift-claims-exist-addr');

    // Claims are canonical — should proceed to verification flow, not return not_found
    expect(result.status).toBe('not_found'); // no verification yet, but claims + twitterResult present
    expect(result.claims).toHaveLength(1);
    expect(result.twitterResult).not.toBeNull();
  });

  test('drift tolerance: returns "not_found" when extractionStatus is extracted but no claims in DB', async () => {
    tokenService.findCached.mockResolvedValue(mockToken({ extractionStatus: ExtractionStatus.Extracted }));

    const result = await pipeline.getStatus('drift-extracted-no-claims-addr');

    expect(result.status).toBe('not_found');
  });
});
