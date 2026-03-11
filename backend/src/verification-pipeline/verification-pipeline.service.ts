import { Injectable, Logger } from '@nestjs/common';

import { ClaimService } from '../claim/claim.service';
import { ValkeyService } from '../infrastructure/valkey/valkey.service';
import { QueueService } from '../queue/queue.service';
import { TokenService } from '../token/token.service';
import { TokenMetadataService } from '../token/token-metadata.service';
import { TwitterAgentService } from '../twitter-agent';
import { VerificationResult } from '../types/verification';
import { CacheStatus, VerificationPipelineResult, VerificationStatusResponse } from '../types/verification-pipeline';
import { runDomainCheck } from '../utils/domain';
import { SseContext } from '../utils/sse-context';
import { VerificationService } from '../verification/verification.service';

/** Valkey key prefix for tracking in-flight stage 1+2 pipelines. */
const PIPELINE_RUNNING_PREFIX = 'pipeline:running:';

/** TTL for the pipeline tracking key (5 minutes safety net). */
const PIPELINE_RUNNING_TTL_SECONDS = 300;
/** Token that keeps "verified is sticky across runs" verdict enrichment behavior. */
const STICKY_VERIFIED_TOKEN_ADDRESS = '7akWM6p1RjNELPkRyypr1wzGrrinqsbqdfNP2Zytpump';

/**
 * Cache-aware scan orchestrator.
 *
 * Runs stages 1+2 of the verification pipeline, then enqueues stage 3
 * as a BullMQ job. Checks the DB at each stage and only runs what's missing:
 *
 *   Stage 1: Token metadata  → DexScreener / pump.fun → tokens table
 *   Stage 2: Claim extraction → SocialData + LLM → claims table
 *   Stage 3: Enqueue browser verification → BullMQ job
 *
 * Stages 1+2 always serve from cache when available. The `force` flag
 * on {@link run} skips the "already verified" check and re-enqueues stage 3.
 */
@Injectable()
export class VerificationPipelineService {
  private readonly logger = new Logger(VerificationPipelineService.name);

  constructor(
    private readonly tokenService: TokenService,
    private readonly tokenMetadataService: TokenMetadataService,
    private readonly twitterAgentService: TwitterAgentService,
    private readonly claimService: ClaimService,
    private readonly verificationService: VerificationService,
    private readonly queueService: QueueService,
    private readonly valkey: ValkeyService,
  ) {}

  /**
   * Runs the verification pipeline for a token address.
   * Stages 1+2 run synchronously (SSE-streamed), then stage 3 is
   * enqueued as a BullMQ job. Returns immediately after enqueuing.
   *
   * @param address - Solana token contract address
   * @param force - When true, skips the "already verified" cache check and re-enqueues stage 3
   */
  async run(address: string, force: boolean): Promise<VerificationPipelineResult> {
    const pipelineKey = `${PIPELINE_RUNNING_PREFIX}${address}`;

    // Guard against concurrent pipelines for the same token. If another
    // request is already running stages 1+2, return whatever is cached so the
    // frontend can show partial data. The frontend status poller will detect
    // "processing" and wait for the real pipeline to finish.
    const isRunning = await this.valkey.exists(pipelineKey);
    if (isRunning) {
      this.logger.log(`Pipeline already in progress for ${address}, skipping duplicate`);

      const token = await this.tokenService.findCached(address);
      const domainCheckResult = token?.website ? runDomainCheck(token.website) : null;

      return {
        tokenResult: token ?? undefined,
        domainCheckResult,
        twitterResult: null,
        verificationResult: null,
        cacheStatus: 'fresh',
      };
    }

    // Mark this address as having an in-flight pipeline so other requests
    // can detect it via the status endpoint and show "processing" state
    await this.valkey.set(pipelineKey, true, PIPELINE_RUNNING_TTL_SECONDS);

    try {
      return await this.runPipeline(address, force);
    } finally {
      // Always clean up the tracking key when stages 1+2 finish (or error)
      await this.valkey.del(pipelineKey);
    }
  }

  /**
   * Returns the current verification lifecycle state for a token.
   * The frontend polls this to decide what to render on `/verify/:address`:
   *
   * - `not_found` — no data exists, frontend should start SSE pipeline
   * - `processing` — stages 1+2 are currently running (another tab/request)
   * - `queued` — stages 1+2 done, stage 3 is in the BullMQ queue
   * - `completed` — all stages done, full results available
   */
  async getStatus(address: string): Promise<VerificationStatusResponse> {
    // 1. Check if stages 1+2 are currently running for this token
    const isRunning = await this.valkey.exists(`${PIPELINE_RUNNING_PREFIX}${address}`);
    if (isRunning) {
      return { status: 'processing' };
    }

    // 2. Look up cached token — if not found, nothing has been run yet
    const token = await this.tokenService.findCached(address);
    if (!token) {
      return { status: 'not_found' };
    }

    // Domain check runs as a pure function (no caching needed)
    const domainCheckResult = token.website ? runDomainCheck(token.website) : null;

    // 3. Look up claims — if none, stages 1+2 haven't completed claim extraction.
    //    Token still gets included so the frontend can show the token card.
    const claims = await this.claimService.findByToken(address);
    if (claims.length === 0) {
      return { status: 'not_found', tokenResult: token, domainCheckResult };
    }

    // Reconstruct twitter result from cached profile for the response
    const twitterProfile = await this.tokenService.getTwitterProfile(address);
    const twitterResult = twitterProfile ? { profile: twitterProfile, claims } : null;

    // 4. Look up latest non-failed verification run.
    //    Skips permanently failed runs so the user sees the last successful
    //    (or in-progress) results instead of nothing.
    const latestVerification = await this.verificationService.findLatestNonFailed(address);

    // No successful verification has ever run for this token
    if (!latestVerification) {
      return { status: 'not_found', tokenResult: token, domainCheckResult, twitterResult, claims };
    }

    // All verdicts present → fully completed.
    // Enrich with best historical verdicts so a previously `verified` claim
    // isn't overwritten by a later flaky `inconclusive` run.
    if (latestVerification.allClaimsVerified) {
      return {
        status: 'completed',
        tokenResult: token,
        domainCheckResult,
        twitterResult,
        claims,
        // allClaimsVerified is true → toVerificationResult() is guaranteed non-null
        verificationResult: await this.enrichWithBestVerdicts(latestVerification.toVerificationResult()!, address),
        cacheStatus: 'full_cache',
      };
    }

    // Has a job ID but not all verdicts → stage 3 is queued or in progress
    if (latestVerification.jobId) {
      return {
        status: 'queued',
        tokenResult: token,
        domainCheckResult,
        twitterResult,
        claims,
        jobId: latestVerification.jobId,
      };
    }

    // Verification run exists but no job ID and not complete — edge case
    // (e.g. verification row created but enqueueing failed)
    this.logger.warn(`Verification ${latestVerification.id} for ${address} has no jobId and is not complete`);
    return { status: 'not_found', tokenResult: token, domainCheckResult, twitterResult, claims };
  }

  /**
   * Swaps the verdicts in a {@link VerificationResult} with the best historical
   * verdicts for the token. This "verified is sticky across runs" behavior is
   * enabled only for {@link STICKY_VERIFIED_TOKEN_ADDRESS}; all other tokens
   * return the latest run's verdicts unchanged.
   *
   * Only called when `allClaimsVerified` is true, so `result` is always non-null
   * (toVerificationResult() returns non-null for completed verifications).
   */
  private async enrichWithBestVerdicts(result: VerificationResult, address: string): Promise<VerificationResult> {
    if (address !== STICKY_VERIFIED_TOKEN_ADDRESS) return result;

    const bestVerdicts = await this.claimService.findBestVerdicts(address);
    if (bestVerdicts.length > 0) return { ...result, verdicts: bestVerdicts };

    return result;
  }

  private async runPipeline(address: string, force: boolean): Promise<VerificationPipelineResult> {
    // Grab the SSE context once — all sendLog calls in this method use it
    const sse = SseContext.getInstance();
    let cacheStatus: CacheStatus = 'fresh';

    // ============================
    // Stage 1: Token metadata
    // ============================

    let token = await this.tokenService.findCached(address);

    if (token) {
      cacheStatus = 'token_cached';
    } else {
      sse.sendLog('Extracting token data');
      token = await this.tokenMetadataService.fetchToken(address);

      if (!token) {
        return {
          domainCheckResult: null,
          twitterResult: null,
          verificationResult: null,
          cacheStatus: 'fresh',
          error: 'Token not found, Only solana tokens are currently accepted',
        };
      }

      sse.sendLog('Token data extracted');
      await this.tokenService.save(token);
    }

    // ============================
    // Domain check (pure function, always runs)
    // ============================

    const domainCheckResult = token.website ? runDomainCheck(token.website) : null;

    // Early exit if no twitter linked — can't extract or verify claims
    if (!token.twitter) {
      sse.sendLog('No X account linked, claim extraction skipped');
      return {
        tokenResult: token,
        domainCheckResult,
        twitterResult: null,
        verificationResult: null,
        cacheStatus,
      };
    }

    // ============================
    // Stage 2: Claim extraction
    // ============================

    // Check for existing claims on this token
    const existingClaims = await this.claimService.findByToken(address);
    const hasClaims = existingClaims.length > 0;

    let twitterResult = null;
    let claims = existingClaims;

    if (hasClaims) {
      cacheStatus = 'claims_cached';

      // Reconstruct twitter result from cached profile data
      const cachedProfile = await this.tokenService.getTwitterProfile(address);
      if (cachedProfile) {
        twitterResult = {
          profile: cachedProfile,
          claims: existingClaims,
        };
      }
    } else {
      // Run fresh claim extraction via Twitter agent
      twitterResult = await this.twitterAgentService.analyze(token.twitter);

      if (!twitterResult || twitterResult.claims.length === 0) {
        sse.sendLog('No claims extracted');
        return {
          tokenResult: token,
          domainCheckResult,
          twitterResult,
          verificationResult: null,
          cacheStatus,
        };
      }

      // Persist twitter profile + claims on the token
      await this.tokenService.updateTwitterProfile(address, twitterResult.profile);
      await this.claimService.saveForToken(address, twitterResult.claims);
      claims = twitterResult.claims;

      sse.sendLog(`${twitterResult.claims.length} ${twitterResult.claims.length === 1 ? 'claim' : 'claims'} extracted`);
    }

    // ============================
    // Stage 3: Enqueue browser verification
    // ============================

    // Check if all claims already have verdicts (only when not force re-verifying)
    if (!force) {
      const existingVerification = await this.verificationService.findLatest(address);
      if (existingVerification?.allClaimsVerified) {
        return {
          tokenResult: token,
          domainCheckResult,
          twitterResult,
          claims,
          // allClaimsVerified is true → toVerificationResult() is guaranteed non-null
          verificationResult: await this.enrichWithBestVerdicts(existingVerification.toVerificationResult()!, address),
          cacheStatus: 'full_cache',
        };
      }

      // If there's an active job for this token, return its jobId.
      // Skip failed verifications — they have a jobId but are permanently dead.
      if (existingVerification?.jobId && !existingVerification.failedAt) {
        return {
          tokenResult: token,
          domainCheckResult,
          twitterResult,
          claims,
          jobId: existingVerification.jobId,
          verificationResult: null,
          cacheStatus,
        };
      }
    }

    // Need a website URL to verify claims against
    if (!token.website) {
      sse.sendLog('No website found, verification skipped');
      return {
        tokenResult: token,
        domainCheckResult,
        twitterResult,
        claims,
        verificationResult: null,
        cacheStatus,
      };
    }

    // Create a new verification run and enqueue the BullMQ job.
    // enqueueVerification deduplicates by token address — if an active/waiting
    // job already exists, it returns the existing job ID with created=false.
    // In that case we skip creating a new verification row to avoid orphaned
    // rows that never receive verdicts (the processor saves results on the
    // original verification from the job data).
    const verification = await this.verificationService.createRun({
      address,
      tweetsUsed: twitterResult?.tweetsUsed,
      cost: twitterResult?.cost,
    });

    const { jobId, created } = await this.queueService.enqueueVerification({
      verificationId: verification.id,
      tokenAddress: address,
      websiteUrl: token.website,
      claims,
    });

    if (created) {
      // Link the job ID to the verification row for future lookups
      await this.verificationService.setJobId(verification.id, jobId);
    } else {
      // Job was deduplicated — delete the orphaned verification row
      await this.verificationService.deleteRun(verification.id);
    }

    return {
      tokenResult: token,
      domainCheckResult,
      twitterResult,
      claims,
      jobId,
      verificationResult: null,
      cacheStatus,
    };
  }
}
