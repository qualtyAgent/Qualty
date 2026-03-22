import { Injectable } from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';

import { InjectDrizzle } from '../infrastructure/persistence/drizzle.inject';
import { DrizzleDB } from '../infrastructure/persistence/drizzle.provider';
import { CostBreakdown } from '../types/cost';
import { VerificationMetadata } from '../types/verification';
import { VerificationRow, VerificationWithVerdicts } from './verification.converters';
import { verifications } from './verification.schema';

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
  /** BullMQ job ID for this verification run. */
  jobId: string;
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
  constructor(@InjectDrizzle() private readonly db: DrizzleDB) {}

  /**
   * Finds the most recent verification for a token address.
   * Eagerly loads `claimVerdicts → claim` so conversion functions
   * like `toClaimVerdict()` have access to claim text.
   * Returns null if no verification exists for this token.
   */
  async findLatestByAddress(address: string): Promise<VerificationWithVerdicts | null> {
    const row = await this.db.query.verifications.findFirst({
      where: eq(verifications.tokenAddress, address),
      orderBy: desc(verifications.createdAt),
      with: { claimVerdicts: { with: { claim: true } } },
    });

    return row ?? null;
  }

  /**
   * Like {@link findLatestByAddress} but skips permanently failed runs.
   * Used by `getStatus()` so that cached page loads fall back to the last
   * successful (or in-progress) verification instead of showing nothing.
   */
  async findLatestNonFailed(address: string): Promise<VerificationWithVerdicts | null> {
    const row = await this.db.query.verifications.findFirst({
      where: and(eq(verifications.tokenAddress, address), isNull(verifications.failedAt)),
      orderBy: desc(verifications.createdAt),
      with: { claimVerdicts: { with: { claim: true } } },
    });

    return row ?? null;
  }

  /**
   * Creates a new verification run for a token.
   * Verdicts are added later by the queue processor via ClaimVerdictRepository.
   */
  async createForToken({ address, jobId, tweetsUsed, cost }: CreateVerificationInput): Promise<VerificationRow> {
    const [row] = await this.db
      .insert(verifications)
      .values({
        tokenAddress: address,
        jobId,
        tweetsUsed: tweetsUsed ?? null,
        cost: cost ?? null,
      })
      .returning();

    return row;
  }

  /**
   * Deletes a verification row by ID.
   * Used to clean up orphaned rows created before job deduplication kicked in.
   */
  async deleteById(id: number): Promise<void> {
    await this.db.delete(verifications).where(eq(verifications.id, id));
  }

  /**
   * Marks a verification run as permanently failed (all BullMQ retries exhausted).
   * Sets `failedAt` so the pipeline and status endpoints skip this dead run
   * and create a new one on the next scan.
   */
  async markFailed(verificationId: number): Promise<void> {
    await this.db
      .update(verifications)
      .set({ failedAt: new Date(), updatedAt: new Date() })
      .where(eq(verifications.id, verificationId));
  }

  /**
   * Saves browser agent run stats (step count, timing, cost, runId)
   * onto an existing verification row.
   */
  async saveVerificationMetadata(verificationId: number, meta: VerificationMetadata): Promise<void> {
    await this.db
      .update(verifications)
      .set({ verificationMetadata: meta, updatedAt: new Date() })
      .where(eq(verifications.id, verificationId));
  }
}
