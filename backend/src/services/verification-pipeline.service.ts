import { Injectable, Logger } from '@nestjs/common';

import { ValkeyService } from '../infrastructure/queue/valkey.service';
import { LogFn } from '../types/common';
import { CacheStatus, VerificationPipelineResult, VerificationStatusResponse } from '../types/verification-pipeline';
import { runDomainCheck } from '../utils/domain';
import { ClaimService } from './claim.service';
import { QueueService } from './queue.service';
import { TokenService } from './token.service';
import { TokenMetadataService } from './token-metadata.service';
import { VerificationService } from './verification.service';

/** Valkey key prefix for tracking in-flight stage 1+2 pipelines. */
const PIPELINE_RUNNING_PREFIX = 'pipeline:running:';

/** TTL for the pipeline tracking key (5 minutes safety net). */
const PIPELINE_RUNNING_TTL_SECONDS = 300;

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
   * @param sendLog - SSE log callback for streaming progress to the frontend
   */
  async run(address: string, force: boolean, sendLog: LogFn): Promise<VerificationPipelineResult> {
    // Mark this address as having an in-flight pipeline so other requests
    // can detect it via the status endpoint and show "processing" state
    const pipelineKey = `${PIPELINE_RUNNING_PREFIX}${address}`;
    await this.valkey.set(pipelineKey, true, PIPELINE_RUNNING_TTL_SECONDS);

    try {
      return await this.runPipeline(address, force, sendLog);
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

    // 4. Look up latest verification run
    const latestVerification = await this.verificationService.findLatest(address);

    // No verification run — claims exist but stage 3 never started
    if (!latestVerification) {
      return { status: 'not_found', tokenResult: token, domainCheckResult, twitterResult, claims };
    }

    // All verdicts present → fully completed
    if (latestVerification.allClaimsVerified) {
      return {
        status: 'completed',
        tokenResult: token,
        domainCheckResult,
        twitterResult,
        claims,
        verificationResult: latestVerification.toVerificationResult(),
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

  private async runPipeline(address: string, force: boolean, sendLog: LogFn): Promise<VerificationPipelineResult> {
    let cacheStatus: CacheStatus = 'fresh';

    // ============================
    // Stage 1: Token metadata
    // ============================

    let token = await this.tokenService.findCached(address);

    if (token) {
      sendLog(`Token found in cache: ${token.name} ($${token.symbol})`);
      cacheStatus = 'token_cached';
    } else {
      sendLog('Fetching token metadata...');
      token = await this.tokenMetadataService.fetchToken(address);

      if (!token) {
        return {
          domainCheckResult: null,
          twitterResult: null,
          verificationResult: null,
          cacheStatus: 'fresh',
          error: 'Token not found on DexScreener or pump.fun',
        };
      }

      sendLog(`Found: ${token.name} ($${token.symbol})`);
      await this.tokenService.save(token);
    }

    // ============================
    // Domain check (pure function, always runs)
    // ============================

    const domainCheckResult = token.website ? runDomainCheck(token.website) : null;
    if (domainCheckResult) {
      sendLog(`Domain check: ${domainCheckResult.passed ? domainCheckResult.domainType : domainCheckResult.reason}`);
    } else {
      sendLog('No website linked — skipping domain check');
    }

    // Early exit if no twitter linked — can't extract or verify claims
    if (!token.twitter) {
      sendLog('No X/Twitter linked — skipping claim extraction');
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
      sendLog(`Found ${existingClaims.length} cached claim(s)`);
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
      sendLog('Extracting claims from X/Twitter...');
      twitterResult = await this.claimService.extractClaims(token.twitter, sendLog);

      if (!twitterResult || twitterResult.claims.length === 0) {
        sendLog('No claims extracted');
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

      sendLog(`Extracted ${twitterResult.claims.length} claim(s)`);
    }

    // ============================
    // Stage 3: Enqueue browser verification
    // ============================

    // Check if all claims already have verdicts (only when not force re-verifying)
    if (!force) {
      const existingVerification = await this.verificationService.findLatest(address);
      if (existingVerification?.allClaimsVerified) {
        sendLog('All claims already verified (cached)');
        return {
          tokenResult: token,
          domainCheckResult,
          twitterResult,
          claims,
          verificationResult: existingVerification.toVerificationResult(),
          cacheStatus: 'full_cache',
        };
      }

      // If there's an active job for this token, return its jobId
      if (existingVerification?.jobId) {
        sendLog('Verification already queued');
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
      sendLog('No website to verify claims against — skipping browser verification');
      return {
        tokenResult: token,
        domainCheckResult,
        twitterResult,
        claims,
        verificationResult: null,
        cacheStatus,
      };
    }

    // Create a new verification run and enqueue the BullMQ job
    const verification = await this.verificationService.createRun({
      address,
      tweetsUsed: twitterResult?.tweetsUsed,
      cost: twitterResult?.cost,
    });

    const jobId = await this.queueService.enqueueVerification({
      verificationId: verification.id,
      tokenAddress: address,
      websiteUrl: token.website,
      claims,
    });

    // Link the job ID to the verification row for future lookups
    await this.verificationService.setJobId(verification.id, jobId);

    sendLog(`Verification queued (${claims.length} claims)`);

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
