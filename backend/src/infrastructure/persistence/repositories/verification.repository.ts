import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ExtractedClaim } from '../../../types/claim';
import { CostBreakdown } from '../../../types/cost';
import { VerificationMetadata } from '../../../types/verification';
import { ClaimEntity } from '../entities/claim.entity';
import { TokenEntity } from '../entities/token.entity';
import { VerificationEntity } from '../entities/verification.entity';

// ============================
// Input types
// ============================

/** All fields needed to create a verification run with its claims. */
export interface CreateVerificationInput {
  /** Token contract address this verification belongs to. */
  address: string;
  /** Tweet texts sent to the LLM (audit/debug). */
  tweetsUsed?: string[] | null;
  /** Per-run cost breakdown (SocialData + LLM). */
  cost?: CostBreakdown | null;
  /** Extracted claims to attach — cascade-inserted with the verification. */
  claims?: ExtractedClaim[];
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
   * Claims are loaded eagerly (defined on the entity), so the returned
   * verification includes all its claims without an extra query.
   * Returns null if no verification exists for this token.
   */
  async findLatestByAddress(address: string): Promise<VerificationEntity | null> {
    return this.repository.findOne({
      where: { token: { address } },
      order: { createdAt: 'DESC' },
    });
  }

  /**
   * Creates a new verification run for a token with optional claims.
   * Claims are cascade-inserted via the entity's `cascade: ['insert']` config,
   * so everything is persisted in a single round-trip.
   */
  async createForToken({ address, tweetsUsed, cost, claims }: CreateVerificationInput): Promise<VerificationEntity> {
    // Build claim entities with position index for stable ordering
    const claimEntities = (claims ?? []).map((c, position) => new ClaimEntity(position, c.claim, c.passCondition));

    return this.repository.save(
      this.repository.create({
        token: { address } as TokenEntity,
        tweetsUsed: tweetsUsed ?? null,
        cost: cost ?? null,
        claims: claimEntities,
      }),
    );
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
