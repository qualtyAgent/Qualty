import { Column, CreateDateColumn, Entity, OneToMany, PrimaryColumn, UpdateDateColumn } from 'typeorm';

import { ClaimEntity } from './claim.entity';

interface AnalysisCost {
  // SocialData API cost in USD for this extraction run.
  socialData: number;
  // LLM cost in USD for claim extraction.
  llm: number;
  // Total cost in USD (socialData + llm).
  total: number;
}

@Entity({ name: 'tokens' })
export class TokenEntity {
  // Token contract address, e.g. "AbC12...".
  @PrimaryColumn({ type: 'varchar', length: 128 })
  address!: string;

  // Token symbol, e.g. "EXT".
  @Column({ type: 'varchar', length: 32 })
  symbol!: string;

  // Token display name, e.g. "ExampleToken".
  @Column({ type: 'varchar', length: 255 })
  name!: string;

  // X URL used for extraction, e.g. "https://x.com/exampletoken".
  @Column({ type: 'varchar', length: 2048, nullable: true })
  twitterUrl?: string | null;

  // Website captured from token metadata, e.g. "https://exampletoken.com/".
  @Column({ type: 'varchar', length: 2048, nullable: true })
  website?: string | null;

  // Exact tweet texts sent to the LLM (audit/debug).
  @Column({ type: 'jsonb', nullable: true })
  tweetsUsed?: string[] | null;

  // Per-run API cost breakdown.
  @Column({ type: 'jsonb', nullable: true })
  cost?: AnalysisCost | null;

  // Claims extracted for this token run.
  @OneToMany(() => ClaimEntity, (claim) => claim.token, {
    cascade: ['insert'],
    eager: true,
  })
  claims!: ClaimEntity[];

  @CreateDateColumn({ type: 'timestamptz' })
  readonly createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  readonly updatedAt!: Date;
}
