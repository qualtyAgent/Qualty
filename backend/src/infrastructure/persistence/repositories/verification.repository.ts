import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';

import { CostBreakdown } from '../../../types/cost';
import { VerificationMetadata } from '../../../types/verification';
import { TokenEntity } from '../entities/token.entity';
import { VerificationEntity } from '../entities/verification.entity';

// ============================
// Input types
// ============================

/**
 * Fields needed to create a verification run.
 * Claims are no longer included here — they belong to the token.
 */
export interface CreateVerificationInput {
  /** Token contract address this verification belongs to. */
  address: string;
  /** Tweet texts sent to the LLM (audit/debug). */
  tweetsUsed?: string[] | null;
  /** Per-run cost breakdown (SocialData + LLM). */
  cost?: CostBreakdown | null;
}

// ============================
// Repository
// ============================

@Injectable()
export class VerificationRepository {
  constructor(
    @InjectRepository(VerificationEntity)
    private readonly repository: Repository<VerificationEntity>,
  ) {}

  /**
   * Finds the most recent verification for a token address.
   * Explicitly loads `claimVerdicts → claim` so conversion methods
   * like `toClaimVerdict()` have access to claim text.
   * Returns null if no verification exists for this token.
   */
  async findLatestByAddress(address: string): Promise<VerificationEntity | null> {
    return this.repository.findOne({
      where: { token: { address } },
      order: { createdAt: 'DESC' },
      relations: { claimVerdicts: { claim: true } },
    });
  }

  /**
   * Like {@link findLatestByAddress} but skips permanently failed runs.
   * Used by `getStatus()` so that cached page loads fall back to the last
   * successful (or in-progress) verification instead of showing nothing.
   */
  async findLatestNonFailed(address: string): Promise<VerificationEntity | null> {
    return this.repository.findOne({
      where: { token: { address }, failedAt: IsNull() },
      order: { createdAt: 'DESC' },
      relations: { claimVerdicts: { claim: true } },
    });
  }

  /**
   * Creates a new verification run for a token.
   * Verdicts are added later by the queue processor via ClaimVerdictRepository.
   */
  async createForToken({ address, tweetsUsed, cost }: CreateVerificationInput): Promise<VerificationEntity> {
    return this.repository.save(
      this.repository.create({
        token: { address } as TokenEntity,
        tweetsUsed: tweetsUsed ?? null,
        cost: cost ?? null,
      }),
    );
  }

  /**
   * Links a BullMQ job ID to a verification run so the frontend
   * can poll job progress for a specific verification.
   */
  async setJobId(verificationId: number, jobId: string): Promise<void> {
    await this.repository.update(verificationId, { jobId });
  }

  /**
   * Deletes a verification row by ID.
   * Used to clean up orphaned rows created before job deduplication kicked in.
   */
  async deleteById(id: number): Promise<void> {
    await this.repository.delete(id);
  }

  /**
   * Marks a verification run as permanently failed (all BullMQ retries exhausted).
   * Sets `failedAt` so the pipeline and status endpoints skip this dead run
   * and create a new one on the next scan.
   */
  async markFailed(verificationId: number): Promise<void> {
    await this.repository.update(verificationId, { failedAt: new Date() });
  }

  /**
   * Saves browser agent run stats (step count, timing, cost, runId)
   * onto an existing verification row.
   */
  async saveVerificationMetadata(verificationId: number, meta: VerificationMetadata): Promise<void> {
    await this.repository.update(verificationId, {
      verificationMetadata: meta,
    });
  }
}
