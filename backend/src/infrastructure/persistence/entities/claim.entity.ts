import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import {
  CLAIM_REASON_CODES,
  CLAIM_STATUSES,
  ClaimReasonCode,
  ClaimStatus,
  ClaimVerdict,
} from '../../../types/verification';
import { VerificationEntity } from './verification.entity';

@Entity({ name: 'claims' })
export class ClaimEntity {
  /** Auto-generated row id. */
  @PrimaryGeneratedColumn()
  id!: number;

  // ============================
  // Claim data (from LLM extraction)
  // ============================

  /** Claim order from the model output (0-based). */
  @Column({ type: 'int' })
  position!: number;

  /** Short claim label, e.g. `"Livestream widget"`. */
  @Column({ type: 'text' })
  claim!: string;

  /** Observable condition proving the claim, e.g. `"Pass if swap returns a quote"`. */
  @Column({ type: 'text' })
  passCondition!: string;

  // ============================
  // Verification results (from browser agent)
  // ============================

  /** Verification verdict — null means not yet verified. */
  @Column({ type: 'enum', enum: [...CLAIM_STATUSES], nullable: true })
  status?: ClaimStatus | null;

  /** Evidence text from the browser agent explaining the verdict. */
  @Column({ type: 'text', nullable: true })
  evidence?: string | null;

  /** Machine-readable reason code, e.g. `"REAL_OUTPUT_OBSERVED"` or `"NEGATIVE_PROOF"`. */
  @Column({ type: 'enum', enum: [...CLAIM_REASON_CODES], nullable: true })
  reasonCode?: ClaimReasonCode | null;

  /** Confidence score from 0.0 to 1.0 assigned by the browser agent's judge. */
  @Column({ type: 'real', nullable: true })
  confidence?: number | null;

  // ============================
  // Relations
  // ============================

  /** Parent verification run this claim belongs to. */
  @ManyToOne(() => VerificationEntity, (verification) => verification.claims, {
    onDelete: 'CASCADE',
    nullable: false,
  })
  @JoinColumn({ name: 'verification_id' })
  verification!: VerificationEntity;

  // ============================
  // Timestamps
  // ============================

  @CreateDateColumn({ type: 'timestamptz' })
  readonly createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  readonly updatedAt!: Date;

  /**
   * Converts this entity to a ClaimVerdict for API responses.
   * Returns null if the claim hasn't been verified yet (no status).
   */
  toClaimVerdict(): ClaimVerdict | null {
    if (!this.status) return null;

    return {
      claim: this.claim,
      status: this.status,
      evidence: this.evidence ?? undefined,
      reasonCode: this.reasonCode ?? undefined,
      confidence: this.confidence ?? undefined,
    };
  }

  /**
   * Creates a ClaimEntity with the required extraction fields.
   * All params are optional so TypeORM can call `new ClaimEntity()`
   * with no arguments when hydrating rows from the DB.
   */
  constructor(position?: number, claim?: string, passCondition?: string) {
    if (position !== undefined) this.position = position;
    if (claim !== undefined) this.claim = claim;
    if (passCondition !== undefined) this.passCondition = passCondition;
  }
}
