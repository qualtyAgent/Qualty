import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { TokenEntity } from './token.entity';

@Entity({ name: 'claims' })
export class ClaimEntity {
  // Internal row id.
  @PrimaryGeneratedColumn()
  id!: number;

  // Claim order from the model output (0-based).
  @Column({ type: 'int' })
  position!: number;

  // Short claim label, e.g. "Livestream widget".
  @Column({ type: 'text' })
  claim!: string;

  // Observable condition proving the claim, e.g. "Pass if swap returns a quote".
  @Column({ type: 'text', name: 'pass_condition' })
  passCondition!: string;

  // Parent token row this claim belongs to.
  @ManyToOne(() => TokenEntity, (token) => token.claims, {
    onDelete: 'CASCADE',
    nullable: false,
  })
  @JoinColumn({ name: 'token_address', referencedColumnName: 'address' })
  token!: TokenEntity;

  // Row creation timestamp.
  @CreateDateColumn({ type: 'timestamptz' })
  readonly createdAt!: Date;

  // Last row update timestamp.
  @UpdateDateColumn({ type: 'timestamptz' })
  readonly updatedAt!: Date;
}
