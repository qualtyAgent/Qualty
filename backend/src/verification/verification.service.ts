import { Injectable, Logger } from '@nestjs/common';

import { ClaimService } from '../claim/claim.service';
import { LangfuseClientService } from '../infrastructure/langfuse';
import { verifyClaims } from '../services/browser-agent/orchestrator';
import { ExtractedClaim } from '../types/claim';
import { ProgressFn } from '../types/common';
import { ClaimVerdict, VerificationResult } from '../types/verification';
import { VerificationEntity } from './verification.entity';
import { CreateVerificationInput, VerificationRepository } from './verification.repository';

/**
 * Verification run lifecycle + browser agent execution.
 *
 * Manages the full lifecycle of verification runs:
 *   - Cache lookups ({@link findLatest})
 *   - Creating new runs ({@link createRun})
 *   - Running the browser agent ({@link verify})
 *   - Saving results ({@link saveResults})
 */
@Injectable()
export class VerificationService {
  private readonly logger = new Logger(VerificationService.name);

  constructor(
    private readonly verificationRepository: VerificationRepository,
    private readonly claimService: ClaimService,
    private readonly langfuseClientService: LangfuseClientService,
  ) {}

  // ============================
  // Cache lookups
  // ============================

  /**
   * Finds the most recent verification for a token address (including failed runs).
   * Used by `runPipeline()` where we need to see the true latest state
   * to decide whether to re-enqueue after a failure.
   */
  async findLatest(address: string): Promise<VerificationEntity | null> {
    return this.verificationRepository.findLatestByAddress(address);
  }

  /**
   * Finds the most recent non-failed verification for a token address.
   * Used by `getStatus()` so cached page loads fall back to the last
   * successful (or in-progress) run instead of showing nothing.
   */
  async findLatestNonFailed(address: string): Promise<VerificationEntity | null> {
    return this.verificationRepository.findLatestNonFailed(address);
  }

  /**
   * Returns the completed verdicts for a token, or null if verification
   * hasn't finished yet. Encapsulates the "find latest non-failed run →
   * check allClaimsVerified → extract verdicts" pattern used by both
   * the pipeline status endpoint and the public API.
   */
  async getVerifiedVerdicts(address: string): Promise<ClaimVerdict[] | null> {
    const latest = await this.verificationRepository.findLatestNonFailed(address);
    if (!latest?.allClaimsVerified) return null;

    // allClaimsVerified is true → toVerificationResult() is guaranteed non-null
    return latest.toVerificationResult()!.verdicts;
  }

  // ============================
  // Persistence
  // ============================

  /**
   * Creates a new verification run for a token.
   * Claims are no longer attached here — they belong to the token.
   */
  async createRun(input: CreateVerificationInput): Promise<VerificationEntity> {
    return this.verificationRepository.createForToken(input);
  }

  /**
   * Links a BullMQ job ID to a verification run so the frontend
   * can poll job progress for a specific verification.
   */
  async setJobId(verificationId: number, jobId: string): Promise<void> {
    await this.verificationRepository.setJobId(verificationId, jobId);
  }

  /**
   * Deletes an orphaned verification run.
   * Called when job deduplication means the new row would never receive verdicts.
   */
  async deleteRun(verificationId: number): Promise<void> {
    await this.verificationRepository.deleteById(verificationId);
  }

  /**
   * Marks a verification run as permanently failed after all BullMQ retries
   * are exhausted. Sets `failedAt` so the pipeline skips this dead run
   * and creates a new one on the next scan.
   */
  async markFailed(verificationId: number): Promise<void> {
    await this.verificationRepository.markFailed(verificationId);
  }

  /**
   * Saves browser agent results onto an existing verification run.
   * Writes the run-level metadata (step count, timing, cost) and then
   * delegates verdict persistence to ClaimService.
   */
  async saveResults(verificationId: number, tokenAddress: string, result: VerificationResult): Promise<void> {
    await this.verificationRepository.saveVerificationMetadata(verificationId, result.metadata);
    await this.claimService.saveVerdicts(verificationId, tokenAddress, result.verdicts);
  }

  // ============================
  // Browser verification
  // ============================

  /**
   * Runs the browser agent to verify claims against a website.
   * Called by the BullMQ worker — no in-process queue logic needed.
   *
   * @param url - The token's website URL to verify claims against
   * @param claims - The extracted claims to verify
   * @param tokenAddress - Solana mint address (passed to wallet context)
   * @param onProgress - Optional callback fired each time a claim finishes,
   *                      so the BullMQ processor can report progress to the frontend
   * @param jobId - BullMQ job ID for log correlation. When provided, all log lines
   *                 from this verification run include `[job:<id>]` so concurrent jobs
   *                 are distinguishable in stdout and Loki.
   */
  async verify(
    url: string,
    claims: ExtractedClaim[],
    tokenAddress?: string,
    onProgress?: ProgressFn,
    jobId?: string,
  ): Promise<VerificationResult> {
    this.logger.log(`Starting verification for ${tokenAddress ?? 'unknown'} against ${url} [job:${jobId ?? 'inline'}]`);
    return verifyClaims(claims, url, this.langfuseClientService.getClient(), tokenAddress, onProgress, jobId);
  }
}
