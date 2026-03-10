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

import { TokenEntity } from '../token/token.entity';
import { CLAIM_LANES, ClaimPlatform, ExtractedClaim } from '../types/claim';
import { ClaimVerdictEntity } from './claim-verdict.entity';

/** Type alias for a single lane value from {@link CLAIM_LANES}. */
type ClaimLane = (typeof CLAIM_LANES)[number];

/**
 * A single utility claim extracted from a token's X/Twitter account.
 *
 * Claims belong to a Token (not a Verification). They're extracted once
 * during Stage 2 and reused across multiple verification runs. Each run
 * produces {@link ClaimVerdictEntity} rows that reference back to these claims.
 */
@Entity({ name: 'claims' })
export class ClaimEntity {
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

  /**
   * Where the feature lives — classified by the extraction LLM.
   * Defaults to 'web' for claims extracted before this field existed.
   */
  @Column({ type: 'enum', enum: ClaimPlatform, default: ClaimPlatform.Web })
  platform!: ClaimPlatform;

  /**
   * Execution lanes classified by the extraction LLM (e.g. `["ui", "wallet-transact"]`).
   * Nullable for claims extracted before LLM lane classification was added —
   * the keyword-based fallback in `classifyClaimTypes()` handles those.
   */
  @Column({ type: 'jsonb', nullable: true })
  lanes?: string[] | null;

  // ============================
  // Relations
  // ============================

  @ManyToOne(() => TokenEntity, (token) => token.claims, {
    onDelete: 'CASCADE',
    nullable: false,
  })
  @JoinColumn({ name: 'token_address', referencedColumnName: 'address' })
  token!: TokenEntity;

  @OneToMany(() => ClaimVerdictEntity, (verdict) => verdict.claim)
  verdicts!: ClaimVerdictEntity[];

  // ============================
  // Timestamps
  // ============================

  @CreateDateColumn({ type: 'timestamptz' })
  readonly createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  readonly updatedAt!: Date;

  /**
   * Creates a ClaimEntity with the required extraction fields.
   * All params are optional so TypeORM can call `new ClaimEntity()`
   * with no arguments when hydrating rows from the DB.
   */
  /** Maps the entity to a plain {@link ExtractedClaim} object (no DB metadata). */
  toExtractedClaim(): ExtractedClaim {
    return {
      claim: this.claim,
      passCondition: this.passCondition,
      platform: this.platform,
      // Convert null → undefined so the optional `lanes` field is absent for old claims.
      // Cast string[] → ClaimLane[] — DB stores plain strings, but Zod validated them on insert.
      lanes: (this.lanes as ClaimLane[] | null) ?? undefined,
    };
  }

  constructor(
    position?: number,
    claim?: string,
    passCondition?: string,
    platform?: ClaimPlatform,
    lanes?: string[] | null,
  ) {
    if (position !== undefined) this.position = position;
    if (claim !== undefined) this.claim = claim;
    if (passCondition !== undefined) this.passCondition = passCondition;
    if (platform !== undefined) this.platform = platform;
    if (lanes !== undefined) this.lanes = lanes;
  }
}
