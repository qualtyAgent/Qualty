import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { CostBreakdown } from '../../../types/cost';
import { ClaimVerdict, VerificationMetadata, VerificationResult } from '../../../types/verification';
import { ClaimEntity } from './claim.entity';
import { TokenEntity } from './token.entity';

/**
 * A single verification run for a token — captures the extraction + verification context.
 * Each time a user scans a token (or force re-scans), a new row is created here.
 * The latest verification's claims determine the cached state for that token.
 */
@Entity({ name: 'verifications' })
export class VerificationEntity {
  /** Auto-generated row id. */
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

  // ============================
  // Relations
  // ============================

  /** Parent token this verification belongs to. */
  @ManyToOne(() => TokenEntity, (token) => token.verifications, {
    onDelete: 'CASCADE',
    nullable: false,
  })
  @JoinColumn({ name: 'token_address', referencedColumnName: 'address' })
  token!: TokenEntity;

  /** Claims extracted during this verification run. */
  @OneToMany(() => ClaimEntity, (claim) => claim.verification, {
    cascade: ['insert'],
    eager: true,
  })
  claims!: ClaimEntity[];

  // ============================
  // Computed properties
  // ============================

  /** True if every claim has a non-null status (browser agent finished all claims). */
  get allClaimsVerified(): boolean {
    return this.claims.length > 0 && this.claims.every((c) => !!c.status);
  }

  /**
   * Reconstructs a VerificationResult from the cached metadata and
   * per-claim verdicts. Returns null if the browser agent hasn't run yet.
   */
  toVerificationResult(): VerificationResult | null {
    if (!this.verificationMetadata) return null;

    return {
      metadata: this.verificationMetadata,
      verdicts: this.claims.map((c) => c.toClaimVerdict()).filter((v): v is ClaimVerdict => v !== null),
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
