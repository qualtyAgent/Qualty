import { randomUUID } from 'node:crypto';

import { Injectable, Logger } from '@nestjs/common';

import { ClaimService } from '../claim/claim.service';
import { DiscordWebhookService } from '../discord';
import { ValkeyService } from '../infrastructure/valkey/valkey.service';
import { MonitorPersistenceService } from '../monitor-infrastructure';
import { QueueService } from '../queue/queue.service';
import { SprinterService } from '../sprinter/sprinter.service';
import { TokenService } from '../token/token.service';
import { TokenMetadataService } from '../token/token-metadata.service';
import {
  SOCIALDATA_OUTAGE_KEY,
  SOCIALDATA_OUTAGE_TTL_SECONDS,
  SocialDataUnavailableError,
  TwitterAgentService,
} from '../twitter-agent';
import { MONITOR_BROADCAST_CHANNEL } from '../types/monitor';
import { MonitoredTokenStatus } from '../types/monitor-status';
import { ExtractionStatus } from '../types/token';
import { CacheStatus, VerificationPipelineResult, VerificationStatusResponse } from '../types/verification-pipeline';
import { runDomainCheck } from '../utils/domain';
import { SseContext } from '../utils/sse-context';
import { allClaimsVerified, toVerificationResult } from '../verification/verification.converters';
import { VerificationService } from '../verification/verification.service';

/** Valkey key prefix for tracking in-flight stage 1+2 pipelines. */
const PIPELINE_RUNNING_PREFIX = 'pipeline:running:';

/** TTL for the pipeline tracking key (5 minutes safety net). */
const PIPELINE_RUNNING_TTL_SECONDS = 300;

/** Valkey key for deduping the SocialData outage Discord alert across replicas. */
const SOCIALDATA_ALERT_KEY = 'alert:socialdata-down';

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
    private readonly sprinterService: SprinterService,
    private readonly monitorPersistenceService: MonitorPersistenceService,
    private readonly discordWebhook: DiscordWebhookService,
  ) {}

  /**
   * Runs the verification pipeline for a token address.
   * Stages 1+2 run synchronously (SSE-streamed), then stage 3 is
   * enqueued as a BullMQ job. Returns immediately after enqueuing.
   *
   * @param address - Solana token contract address
   * @param force - When true, skips the "already verified" cache check and re-enqueues stage 3
   * @param notifyDiscord - When true, the processor sends a Discord webhook on completion
   * @param triggerSprinter - When true, fires a Qualty Sprinter crawl in parallel with stage 3
   */
  async run(
    address: string,
    force: boolean,
    notifyDiscord = false,
    triggerSprinter = false,
  ): Promise<VerificationPipelineResult> {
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
        skipped: true,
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
      return await this.runPipeline(address, force, notifyDiscord, triggerSprinter);
    } finally {
      // Always clean up the tracking key when stages 1+2 finish (or error)
      await this.valkey.del(pipelineKey);
    }
  }

  /**
   * Returns the current verification lifecycle state for a token.
   * The frontend polls this to decide what to render on `/verify/:address`:
   *
   * Note: this endpoint never returns `'service_error'`. The pipeline does
   * not persist that state - when SocialData is unavailable, no extraction
   * status is written, so a refresh during/after an outage will see
   * `'not_found'` and naturally trigger a fresh SSE run that retries the
   * upstream. The `'service_error'` signal is delivered through the SSE
   * result only.
   *
   *
   * - `not_found` — no data exists, frontend should start SSE pipeline
   * - `processing` — stages 1+2 are currently running (another tab/request)
   * - `no_claims` — extraction completed but found nothing to verify (no twitter or zero claims)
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

    // 3. Look up claims — claims are canonical, so check them first.
    //    If claims exist, proceed with the verification flow regardless of extractionStatus.
    const claims = await this.claimService.findByToken(address);
    if (claims.length === 0) {
      // No claims in DB — use extractionStatus to distinguish
      // "never completed" from "completed with nothing to verify".

      if (token.extractionStatus === ExtractionStatus.NoTwitter) {
        return { status: 'no_claims', tokenResult: token, domainCheckResult, twitterResult: null };
      }

      if (token.extractionStatus === ExtractionStatus.NoClaims) {
        // Drift tolerance: if the twitter profile write failed, downgrade
        // to not_found so the user can retry instead of seeing misleading copy.
        const twitterProfile = await this.tokenService.getTwitterProfile(address);
        if (!twitterProfile) return { status: 'not_found', tokenResult: token, domainCheckResult };

        return {
          status: 'no_claims',
          tokenResult: token,
          domainCheckResult,
          twitterResult: { profile: twitterProfile, claims: [] },
        };
      }

      // extractionStatus is null (never completed / failed) or 'extracted' (drift — status
      // says extracted but no claims found). Either way, allow retry.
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
    if (allClaimsVerified(latestVerification)) {
      // allClaimsVerified is true → toVerificationResult() is guaranteed non-null
      const result = toVerificationResult(latestVerification)!;
      const enrichedVerdicts = await this.claimService.enrichWithBestVerdicts(result.verdicts, address);
      return {
        status: 'completed',
        tokenResult: token,
        domainCheckResult,
        twitterResult,
        claims,
        verificationResult: { ...result, verdicts: enrichedVerdicts },
        cacheStatus: 'full_cache',
      };
    }

    // Not all verdicts yet → stage 3 is queued or in progress
    return {
      status: 'queued',
      tokenResult: token,
      domainCheckResult,
      twitterResult,
      claims,
      jobId: latestVerification.jobId,
    };
  }

  private async runPipeline(
    address: string,
    force: boolean,
    notifyDiscord: boolean,
    triggerSprinter: boolean,
  ): Promise<VerificationPipelineResult> {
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

    // Optionally kick off a Qualty Sprinter scan in parallel (set by the monitor).
    // Fire-and-forget so the browser-agent verification and the website crawl run
    // concurrently. SprinterService handles its own Valkey lock + cache, so this
    // is safe against duplicate invocations from the frontend.
    //
    // Pass `force` through so a forced pipeline run (monitor re-verification)
    // also bypasses the Sprinter cache — otherwise fresh browser-agent verdicts
    // would be paired with a stale crawl in the Discord embed.
    //
    // TODO(architecture): this fire-and-forget plus the best-effort
    // `findCached` lookup in VerificationProcessor is a coordination smell —
    // two independent async tasks (crawl + browser verify) produce data that
    // gets joined for a single Discord embed, but nothing awaits both. Today
    // it works because browser verify (minutes) is reliably slower than the
    // crawl (seconds); on the rare inversion the Discord embed ships without
    // the Sprinter summary. Cleaner refactor: move the sprinter trigger into
    // the BullMQ processor and run it alongside `verify()` with `Promise.all`,
    // so the processor owns both promises and the Discord step has
    // deterministic inputs. Keeps standalone sprinter/verify paths unchanged.
    if (triggerSprinter && token.website) {
      void this.sprinterService.run(address, force).catch((err) => {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.error(`Background sprinter failed for ${address}: ${message}`);
      });
    }

    // Early exit if no twitter linked — can't extract or verify claims. Same write-order convention as the no-claims
    // branch below: monitor shadow FIRST, then extraction_status. Bias toward "next scan re-runs the analyzer" on
    // partial failure rather than "monitor row stuck at in_queue forever".
    if (!token.twitter) {
      await this.markMonitorTerminal(address, MonitoredTokenStatus.NoClaims);
      await this.tokenService.updateExtractionStatus(address, ExtractionStatus.NoTwitter);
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
      // Circuit-break on a known outage. The 5-min indicator is set/refreshed
      // by the catch below; while it's live, skip the upstream call entirely
      // to avoid hammering an upstream we already know is down. The natural
      // TTL decay lets the next request after expiry probe the upstream again.
      if (await this.valkey.exists(SOCIALDATA_OUTAGE_KEY)) {
        sse.sendLog('Service issue, claim extraction temporarily unavailable');
        await this.markMonitorTerminal(address, MonitoredTokenStatus.ServiceError);
        return {
          tokenResult: token,
          domainCheckResult,
          twitterResult: null,
          verificationResult: null,
          cacheStatus,
          status: 'service_error',
        };
      }

      // Run fresh claim extraction via Twitter agent
      try {
        twitterResult = await this.twitterAgentService.analyze(token.twitter);
      } catch (err) {
        if (err instanceof SocialDataUnavailableError) {
          sse.sendLog('Service issue, claim extraction temporarily unavailable');
          // Await so the outage indicator + Discord alert have landed before we return service_error to the SSE
          // consumer. `recordServiceOutage` swallows all errors internally so this can't throw.
          await this.recordServiceOutage();
          await this.markMonitorTerminal(address, MonitoredTokenStatus.ServiceError);
          return {
            tokenResult: token,
            domainCheckResult,
            twitterResult: null,
            verificationResult: null,
            cacheStatus,
            status: 'service_error',
          };
        }
        throw err;
      }

      // Agent failure (API down, bad handle, LLM error) — don't cache, allow retry.
      // We deliberately do NOT touch extraction_status here so the next scan re-runs
      // the analyzer. But we DO mark the monitor row as Failed so the row doesn't
      // sit at `in_queue` forever (Failed → InQueue is a valid manual-retry transition).
      if (!twitterResult) {
        await this.markMonitorTerminal(address, MonitoredTokenStatus.Failed);
        sse.sendLog('No claims extracted');
        return {
          tokenResult: token,
          domainCheckResult,
          twitterResult: null,
          verificationResult: null,
          cacheStatus,
        };
      }

      // Twitter analyzed but zero claims found — cache as terminal outcome.
      // Write order is deliberate: monitored_tokens.status FIRST, tokens.extraction_status
      // SECOND. These aren't transactional (separate writes / no shared transaction), so
      // any partial failure must leave the system in a state the next scan can self-heal.
      // Writing the monitor shadow first means the worst-case partial failure is
      // (extraction_status=null + monitor=no_claims). The next pipeline run sees
      // claims=[] + extraction_status=null and re-runs the analyzer, which retries both
      // writes. The reverse order would leave (extraction_status=no_claims + monitor=in_queue)
      // — exactly the original Bug B desync, just rarer.
      if (twitterResult.claims.length === 0) {
        await this.tokenService.updateTwitterProfile(address, twitterResult.profile);
        await this.markMonitorTerminal(address, MonitoredTokenStatus.NoClaims);
        await this.tokenService.updateExtractionStatus(address, ExtractionStatus.NoClaims);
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
      await this.tokenService.updateExtractionStatus(address, ExtractionStatus.Extracted);
      claims = twitterResult.claims;

      sse.sendLog(`${twitterResult.claims.length} ${twitterResult.claims.length === 1 ? 'claim' : 'claims'} extracted`);
    }

    // ============================
    // Stage 3: Enqueue browser verification
    // ============================

    // Check if all claims already have verdicts (only when not force re-verifying)
    if (!force) {
      const existingVerification = await this.verificationService.findLatest(address);
      if (existingVerification && allClaimsVerified(existingVerification)) {
        // allClaimsVerified is true → toVerificationResult() is guaranteed non-null
        const result = toVerificationResult(existingVerification)!;
        const enrichedVerdicts = await this.claimService.enrichWithBestVerdicts(result.verdicts, address);
        return {
          tokenResult: token,
          domainCheckResult,
          twitterResult,
          claims,
          verificationResult: { ...result, verdicts: enrichedVerdicts },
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

    // Generate the job ID upfront so the verification row and BullMQ job
    // share the same ID from the start (no separate setJobId update needed).
    const jobId = randomUUID();

    // Create a new verification run and enqueue the BullMQ job.
    // enqueueVerification deduplicates by token address — if an active/waiting
    // job already exists, it returns the existing job ID with created=false.
    // In that case we delete the verification row to avoid orphaned rows
    // that never receive verdicts (the processor saves results on the
    // original verification from the job data).
    const verification = await this.verificationService.createRun({
      address,
      jobId,
      tweetsUsed: twitterResult?.tweetsUsed,
      cost: twitterResult?.cost,
    });

    const enqueueResult = await this.queueService.enqueueVerification(
      {
        verificationId: verification.id,
        tokenAddress: address,
        websiteUrl: token.website,
        claims,
        notifyDiscord,
      },
      jobId,
    );

    if (!enqueueResult.created) {
      // Job was deduplicated — delete the orphaned verification row.
      // Return the existing job's ID so the frontend polls the right job.
      await this.verificationService.deleteRun(verification.id);
    }

    return {
      tokenResult: token,
      domainCheckResult,
      twitterResult,
      claims,
      jobId: enqueueResult.jobId,
      verificationResult: null,
      cacheStatus,
    };
  }

  /**
   * Marks a monitor-detected token with a terminal pipeline status and broadcasts
   * the status change to API replicas. No-op for tokens that have no monitor row
   * (manual user scans) — `updateStatus` returns `false` and we skip the publish.
   *
   * The pipeline owns these writes (rather than the trade-watcher) so the row
   * never gets stuck at `in_queue` on stage-2 early-exits, and so the status
   * change is durable even when an axios timeout + retry from the trade-watcher
   * hits the pipeline-running lock and returns `{skipped:true}` to the trade-
   * watcher's HTTP caller.
   *
   * Statuses written here today:
   * - `NoClaims` — analyzer ran and found nothing, or no twitter linked
   * - `ServiceError` — SocialData 402 / outage circuit-breaker
   * - `Failed` — analyzer threw a non-`SocialDataUnavailableError` (transient)
   */
  private async markMonitorTerminal(address: string, status: MonitoredTokenStatus): Promise<void> {
    const updated = await this.monitorPersistenceService.updateStatus(address, status);
    if (updated) {
      await this.valkey.publish(MONITOR_BROADCAST_CHANNEL, {
        type: 'status_change',
        address,
        status,
      });
    }
  }

  /**
   * Records a SocialData outage: refreshes the public-API outage indicator
   * and, only if this is a *fresh* incident (not a continuation of an
   * already-active outage), fires a Discord alert.
   *
   * "Fresh" means the outage indicator was not set when we entered this
   * method. While the indicator is live (5-min sliding window refreshed on
   * every observed outage), we consider 402s/5xx/network failures to be
   * the same ongoing incident and do not re-alert. Once the indicator
   * decays (SocialData recovered for at least 5 minutes), the next outage
   * counts as a new incident and fires a new alert.
   *
   * Cross-replica safety: even on a fresh incident, we use `setNx` on the
   * alert key so only one replica fires the Discord webhook if multiple
   * pipelines hit the upstream simultaneously. The alert key's TTL matches
   * the outage indicator so it can't outlive the incident it dedups.
   */
  private async recordServiceOutage(): Promise<void> {
    try {
      const wasActive = await this.valkey.exists(SOCIALDATA_OUTAGE_KEY);

      await this.valkey.set(SOCIALDATA_OUTAGE_KEY, '1', SOCIALDATA_OUTAGE_TTL_SECONDS);

      if (wasActive) return;

      const fired = await this.valkey.setNx(SOCIALDATA_ALERT_KEY, '1', SOCIALDATA_OUTAGE_TTL_SECONDS);
      if (!fired) return;

      await this.discordWebhook.sendServiceAlert(
        'SocialData outage detected',
        'Verification pipeline returning service_error to users. ' +
          'Check upstream health (credits, status page, network).',
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Failed to record SocialData outage: ${message}`);
    }
  }
}
