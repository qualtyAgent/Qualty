import { Column, CreateDateColumn, Entity, JoinColumn, OneToOne, PrimaryColumn, UpdateDateColumn } from 'typeorm';

import { TokenEntity } from '../token/token.entity';
import { MonitorTokenStatus } from '../types/monitor-status';

/**
 * Tracks the monitoring lifecycle status for a token detected by the monitor.
 *
 * Status transitions: monitoring → in_queue → verifying → verification_complete.
 * Tokens with status `monitoring` are deleted when they go stale (no trades).
 * Tokens that reach `verification_complete` stay permanently.
 */
@Entity({ name: 'monitor_token_status' })
export class MonitorTokenStatusEntity {
  /** Solana token mint address — FK to tokens.address. */
  @PrimaryColumn({ type: 'varchar' })
  address!: string;

  /** Current lifecycle status. */
  @Column({ type: 'enum', enum: MonitorTokenStatus, default: MonitorTokenStatus.Monitoring })
  status!: MonitorTokenStatus;

  @OneToOne(() => TokenEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'address' })
  token!: TokenEntity;

  @CreateDateColumn({ type: 'timestamptz' })
  readonly detectedAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  readonly updatedAt!: Date;
}
