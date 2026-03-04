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
import { ClaimVerdictEntity } from './claim-verdict.entity';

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
  constructor(position?: number, claim?: string, passCondition?: string) {
    if (position !== undefined) this.position = position;
    if (claim !== undefined) this.claim = claim;
    if (passCondition !== undefined) this.passCondition = passCondition;
  }
}
