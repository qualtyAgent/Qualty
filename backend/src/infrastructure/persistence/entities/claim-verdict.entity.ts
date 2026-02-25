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
import { ClaimEntity } from './claim.entity';
import { VerificationEntity } from './verification.entity';

/**
 * Stores the result of verifying a single claim in a specific verification run.
 *
 * Each verification run produces one verdict per claim. This lets us keep
 * a history of verdicts across multiple runs (e.g. for majority voting or
 * filtering out flaky "untestable" results in the future).
 */
@Entity({ name: 'claim_verdicts' })
export class ClaimVerdictEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  // ============================
  // Verdict data (from browser agent)
  // ============================

  /** Verification verdict — the browser agent's conclusion for this claim. */
  @Column({ type: 'enum', enum: [...CLAIM_STATUSES] })
  status!: ClaimStatus;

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

  /** The verification run that produced this verdict. */
  @ManyToOne(() => VerificationEntity, (verification) => verification.claimVerdicts, {
    onDelete: 'CASCADE',
    nullable: false,
  })
  @JoinColumn({ name: 'verification_id' })
  verification!: VerificationEntity;

  /** The claim this verdict is about. */
  @ManyToOne(() => ClaimEntity, (claim) => claim.verdicts, {
    onDelete: 'CASCADE',
    nullable: false,
  })
  @JoinColumn({ name: 'claim_id' })
  claim!: ClaimEntity;

  // ============================
  // Timestamps
  // ============================

  @CreateDateColumn({ type: 'timestamptz' })
  readonly createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  readonly updatedAt!: Date;

  /**
   * Converts this entity to a ClaimVerdict for API responses.
   * Pulls the claim text from the related ClaimEntity so the frontend
   * gets a self-contained verdict object.
   */
  toClaimVerdict(): ClaimVerdict | null {
    // Guard: claim relation must be loaded (via explicit `relations` in the query).
    // Returns null if the relation wasn't loaded, so callers can filter gracefully.
    if (!this.claim) return null;

    return {
      claim: this.claim.claim,
      status: this.status,
      evidence: this.evidence ?? undefined,
      reasonCode: this.reasonCode ?? undefined,
      confidence: this.confidence ?? undefined,
    };
  }

  /**
   * Creates a ClaimVerdictEntity from a browser agent verdict.
   * All params are optional so TypeORM can call `new ClaimVerdictEntity()`
   * with no arguments when hydrating rows from the DB.
   */
  constructor(verdict?: ClaimVerdict, claimEntity?: ClaimEntity, verificationId?: number) {
    if (!verdict || !claimEntity || verificationId === undefined) return;

    this.status = verdict.status;
    this.evidence = verdict.evidence ?? null;
    this.reasonCode = verdict.reasonCode ?? null;
    this.confidence = verdict.confidence ?? null;
    this.claim = claimEntity;
    this.verification = { id: verificationId } as VerificationEntity;
  }
}
