import { Injectable, Logger } from '@nestjs/common';

import { VerificationEntity } from '../infrastructure/persistence/entities/verification.entity';
import { LearningRepository } from '../infrastructure/persistence/repositories/learning.repository';
import {
  CreateVerificationInput,
  VerificationRepository,
} from '../infrastructure/persistence/repositories/verification.repository';
import { ExtractedClaim } from '../types/claim';
import { ProgressFn } from '../types/common';
import { VerificationResult } from '../types/verification';
import { verifyClaims } from './browser-agent/orchestrator';
import { ClaimService } from './claim.service';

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
    private readonly learningsRepo: LearningRepository,
  ) {}

  // ============================
  // Cache lookups
  // ============================

  /**
   * Finds the most recent verification for a token address.
   * Returns the full entity with eager-loaded claim verdicts, or null
   * if no verification has ever been run for this token.
   */
  async findLatest(address: string): Promise<VerificationEntity | null> {
    return this.verificationRepository.findLatestByAddress(address);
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
   */
  async verify(
    url: string,
    claims: ExtractedClaim[],
    tokenAddress?: string,
    onProgress?: ProgressFn,
  ): Promise<VerificationResult> {
    this.logger.log(`Starting verification for ${tokenAddress ?? 'unknown'} against ${url}`);
    return verifyClaims(claims, url, this.learningsRepo, tokenAddress, onProgress);
  }
}
