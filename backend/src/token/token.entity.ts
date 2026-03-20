import { Column, CreateDateColumn, Entity, Index, OneToMany, PrimaryColumn, UpdateDateColumn } from 'typeorm';

import { ClaimEntity } from '../claim/claim.entity';
import { SprintEntity } from '../sprinter/sprint.entity';
import { Token } from '../types/token';
import { TwitterProfile } from '../types/twitter';
import { VerificationEntity } from '../verification/verification.entity';

@Entity({ name: 'tokens' })
@Index('IDX_tokens_is_from_monitor', ['isFromMonitor'], { where: '"is_from_monitor" = true' })
export class TokenEntity {
  // ============================
  // Core identity
  // ============================

  /** Token contract address, e.g. `"AbC12..."`. */
  @PrimaryColumn({ type: 'varchar', length: 128 })
  address!: string;

  /** Token symbol, e.g. `"EXT"`. */
  @Column({ type: 'varchar', length: 32 })
  symbol!: string;

  /** Token display name, e.g. `"ExampleToken"`. */
  @Column({ type: 'varchar', length: 255 })
  name!: string;

  // ============================
  // Token metadata (cached from DexScreener / pump.fun)
  // ============================

  /** Token image URL — DexScreener CDN link or Pinata-rewritten IPFS URL. */
  @Column({ type: 'varchar', length: 2048, nullable: true })
  image?: string | null;

  /** USD market cap at the time of extraction. */
  @Column({ type: 'real', default: 0 })
  marketCap!: number;

  /** USD liquidity at the time of extraction. */
  @Column({ type: 'real', default: 0 })
  liquidity!: number;

  /** DexScreener pair URL, e.g. `"https://dexscreener.com/solana/..."`. */
  @Column({ type: 'varchar', length: 2048, nullable: true })
  dexUrl?: string | null;

  /** Telegram group URL if linked by the project. */
  @Column({ type: 'varchar', length: 2048, nullable: true })
  telegram?: string | null;

  /** All website entries from DexScreener `info.websites` — array of `{ url, label }` objects. */
  @Column({ type: 'jsonb', nullable: true })
  websites?: { url: string; label: string }[] | null;

  /** Primary website URL from token metadata, e.g. `"https://exampletoken.com/"`. */
  @Column({ type: 'varchar', length: 2048, nullable: true })
  website?: string | null;

  // ============================
  // Twitter / X profile (cached from SocialData API)
  // ============================

  /** X URL used for extraction, e.g. `"https://x.com/exampletoken"`. */
  @Column({ type: 'varchar', length: 2048, nullable: true })
  twitterUrl?: string | null;

  /** Cached X handle without `@`, e.g. `"exampletoken"`. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  twitterHandle?: string | null;

  /** Cached X bio text at the time of extraction. */
  @Column({ type: 'text', nullable: true })
  twitterBio?: string | null;

  /** Cached X follower count at the time of extraction. */
  @Column({ type: 'int', nullable: true })
  twitterFollowers?: number | null;

  // ============================
  // Monitor
  // ============================

  /** True when this token was detected by the Qualty Monitor (not a manual scan). */
  @Column({ type: 'boolean', default: false })
  isFromMonitor!: boolean;

  // ============================
  // Relations
  // ============================

  /** Claims extracted from this token's X/Twitter account. */
  @OneToMany(() => ClaimEntity, (claim) => claim.token)
  claims!: ClaimEntity[];

  /** All verification runs for this token (ordered by `createdAt` in queries). */
  @OneToMany(() => VerificationEntity, (verification) => verification.token)
  verifications!: VerificationEntity[];

  /** Cached sprinter scan results for this token. */
  @OneToMany(() => SprintEntity, (sprint) => sprint.token)
  sprints!: SprintEntity[];

  // ============================
  // Computed properties
  // ============================

  /**
   * Converts this entity into the plain Token interface.
   * Nullable DB columns (`string | null`) are mapped to `undefined`
   * via `??` so the Token type stays clean (optional, not nullable).
   */
  toToken(): Token {
    return {
      address: this.address,
      name: this.name,
      symbol: this.symbol,
      image: this.image ?? undefined,
      marketCap: this.marketCap,
      liquidity: this.liquidity,
      dexUrl: this.dexUrl ?? undefined,
      website: this.website ?? undefined,
      websites: this.websites ?? [],
      twitter: this.twitterUrl ?? undefined,
      telegram: this.telegram ?? undefined,
    };
  }

  /**
   * Extracts the cached Twitter/X profile from this entity.
   * Returns null if no twitter handle has been stored yet (i.e.
   * SocialData extraction hasn't run for this token).
   */
  toTwitterProfile(): TwitterProfile | null {
    if (!this.twitterHandle) return null;

    return {
      handle: this.twitterHandle,
      bio: this.twitterBio ?? undefined,
      followers: this.twitterFollowers ?? undefined,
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
