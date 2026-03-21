import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  OneToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

import { TokenEntity } from '../token/token.entity';
import { MonitorFeedToken } from '../types/monitor';
import { MonitoredTokenStatus } from '../types/monitor-status';

/**
 * Tracks the monitoring lifecycle status for a token detected by the monitor.
 *
 * Status transitions: monitoring → in_queue → verifying → verification_complete.
 * Tokens with status `monitoring` are deleted when they go stale (no trades).
 * Tokens that reach `verification_complete` stay permanently.
 */
@Entity({ name: 'monitored_tokens' })
export class MonitoredTokenEntity {
  /** Solana token mint address — FK to tokens.address. */
  @PrimaryColumn({ type: 'varchar' })
  address!: string;

  /** Current lifecycle status. */
  @Index()
  @Column({ type: 'enum', enum: MonitoredTokenStatus, default: MonitoredTokenStatus.Monitoring })
  status!: MonitoredTokenStatus;

  @OneToOne(() => TokenEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'address' })
  token!: TokenEntity;

  @CreateDateColumn({ type: 'timestamptz' })
  readonly detectedAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  readonly updatedAt!: Date;

  /** Converts to a {@link MonitorFeedToken} for WebSocket broadcast or watchlist rebuild. */
  toFeedToken(): MonitorFeedToken {
    return {
      address: this.address,
      symbol: this.token.symbol,
      name: this.token.name,
      image: this.token.image ?? null,
      twitterUrl: this.token.twitterUrl ?? null,
      twitterHandle: this.token.twitterHandle ?? null,
      websiteUrl: this.token.website ?? '',
      // TODO: is this UTC safe?
      detectedAt: this.detectedAt.toISOString(),
    };
  }
}
