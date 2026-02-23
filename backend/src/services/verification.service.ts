import { Injectable } from '@nestjs/common';

import { VerificationEntity } from '../infrastructure/persistence/entities/verification.entity';
import { LearningRepository } from '../infrastructure/persistence/repositories/learning.repository';
import {
  CreateVerificationInput,
  VerificationRepository,
} from '../infrastructure/persistence/repositories/verification.repository';
import { ExtractedClaim } from '../types/claim';
import { VerificationResult } from '../types/verification';
import { verifyClaims } from './browser-agent/orchestrator';
import { verifyRunQueue } from './browser-agent/queue/verifyRunQueue';
import { ClaimService } from './claim.service';

// ====================================================================
// VerificationService — verification run lifecycle + browser agent.
//
// Manages the full lifecycle of verification runs:
//   - Cache lookups (findLatest)
//   - Creating new runs with claims (createWithClaims)
//   - Saving browser agent results (saveResults → metadata + verdicts)
//   - Running the browser agent itself (verify)
// ====================================================================

@Injectable()
export class VerificationService {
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
   * Returns the full entity with eager-loaded claims, or null
   * if no verification has ever been run for this token.
   */
  async findLatest(address: string): Promise<VerificationEntity | null> {
    return this.verificationRepository.findLatestByAddress(address);
  }

  // ============================
  // Persistence
  // ============================

  /**
   * Creates a new verification run for a token with its extracted claims.
   * Claims are cascade-inserted in a single round-trip via the entity config.
   */
  async createWithClaims(input: CreateVerificationInput): Promise<VerificationEntity> {
    return this.verificationRepository.createForToken(input);
  }

  /**
   * Saves browser agent results onto an existing verification run.
   * Writes the run-level metadata (step count, timing, cost) and then
   * delegates verdict persistence to ClaimService.
   */
  async saveResults(verificationId: number, result: VerificationResult): Promise<void> {
    await this.verificationRepository.saveVerificationMetadata(verificationId, result.metadata);
    await this.claimService.saveVerdicts(verificationId, result.verdicts);
  }

  // ============================
  // Browser verification
  // ============================

  /**
   * Runs the browser agent to verify claims against a website.
   * Uses a queue when VERIFY_USE_QUEUE=true (disabled in production
   * by default since the in-memory queue isn't durable across restarts).
   */
  async verify(url: string, claims: ExtractedClaim[]): Promise<VerificationResult> {
    const useQueue = process.env.VERIFY_USE_QUEUE === 'true';
    const isProduction = process.env.NODE_ENV === 'production';
    const allowInProcessQueueInProd = process.env.VERIFY_ALLOW_INPROCESS_QUEUE_IN_PROD === 'true';

    // In-memory queue is intentionally disabled in production by default because
    // it is not durable across process crashes/restarts.
    if (useQueue && isProduction && !allowInProcessQueueInProd) {
      console.warn('[VERIFY_QUEUE] In-process queue disabled in production; running verification inline.');
      return verifyClaims(claims, url, this.learningsRepo);
    }

    if (useQueue) {
      const queuedId = `verify-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
      return verifyRunQueue.enqueue(queuedId, () => verifyClaims(claims, url, this.learningsRepo));
    }
    return verifyClaims(claims, url, this.learningsRepo);
  }
}
