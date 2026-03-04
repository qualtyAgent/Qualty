import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { ClaimVerdictEntity } from '../claim/claim-verdict.entity';
import { TokenEntity } from '../token/token.entity';
import { CostBreakdown } from '../types/cost';
import { ClaimVerdict, VerificationMetadata, VerificationResult } from '../types/verification';

/**
 * A single verification run for a token — captures the browser agent context.
 * Each time claims are verified (or force re-verified), a new row is created here.
 * Verdicts are stored in the related {@link ClaimVerdictEntity} rows.
 */
@Entity({ name: 'verifications' })
@Index('IDX_verifications_token_non_failed', ['token', 'createdAt'], {
  where: '"failed_at" IS NULL',
})
export class VerificationEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  // ============================
  // Extraction metadata (audit / cost tracking)
  // ============================

  /** Exact tweet texts sent to the LLM during claim extraction (audit/debug). */
  @Column({ type: 'jsonb', nullable: true })
  tweetsUsed?: string[] | null;

  /** Per-run API cost breakdown (SocialData + LLM) for the extraction stage. */
  @Column({ type: 'jsonb', nullable: true })
  cost?: CostBreakdown | null;

  // ============================
  // Verification metadata (cached browser agent run stats)
  // ============================

  /** Aggregate stats from the browser verification run. Null if verification hasn't run yet. */
  @Column({ type: 'jsonb', nullable: true })
  verificationMetadata?: VerificationMetadata | null;

  /** BullMQ job ID linking this verification run to a queue job. Null for legacy rows. */
  @Column({ type: 'varchar', length: 128, nullable: true })
  jobId?: string | null;

  /**
   * Set when the BullMQ job exhausts all retry attempts and permanently fails.
   * Pipeline and status checks treat a verification with `failedAt` as dead —
   * re-scans create a new verification run instead of returning the old job ID.
   */
  @Column({ type: 'timestamptz', nullable: true })
  failedAt?: Date | null;

  // ============================
  // Relations
  // ============================

  @ManyToOne(() => TokenEntity, (token) => token.verifications, {
    onDelete: 'CASCADE',
    nullable: false,
  })
  @JoinColumn({ name: 'token_address', referencedColumnName: 'address' })
  token!: TokenEntity;

  /** Per-claim verdicts from the browser agent. Loaded explicitly via `relations` in repo queries. */
  @OneToMany(() => ClaimVerdictEntity, (verdict) => verdict.verification, {
    cascade: ['insert'],
  })
  claimVerdicts!: ClaimVerdictEntity[];

  // ============================
  // Computed properties
  // ============================

  /**
   * True if this run has produced a verdict for every claim on the token.
   * Uses the verdict count — if verdicts are eagerly loaded and non-empty,
   * the browser agent finished all claims.
   */
  get allClaimsVerified(): boolean {
    return this.claimVerdicts.length > 0 && this.claimVerdicts.every((v) => !!v.status);
  }

  /**
   * Reconstructs a VerificationResult from the cached metadata and
   * per-claim verdicts. Returns null if the browser agent hasn't run yet.
   */
  toVerificationResult(): VerificationResult | null {
    if (!this.verificationMetadata) return null;

    return {
      metadata: this.verificationMetadata,
      // Filter out nulls — a verdict returns null if its claim relation wasn't loaded
      verdicts: this.claimVerdicts.map((v) => v.toClaimVerdict()).filter((v): v is ClaimVerdict => v !== null),
    };
  }

  // ============================
  // Timestamps
  // ============================

  @CreateDateColumn({ type: 'timestamptz' })
  readonly createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  readonly updatedAt!: Date;
}
