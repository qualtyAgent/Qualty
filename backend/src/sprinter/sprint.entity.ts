import { Column, CreateDateColumn, Entity, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

import { TokenEntity } from '../token/token.entity';
import { SprintCheckResult, SprintResult } from '../types/sprinter';
import { DomainCheckResult } from '../types/verification-pipeline';

/**
 * Persisted result of a Sprinter scan.
 *
 * Caches the crawl output (check verdicts, pages visited, duration) so
 * repeat scans for the same token return instantly instead of re-crawling.
 * The UUID primary key doubles as a log correlation ID — all crawl logs
 * are prefixed with `[sprint:{id}]` for tracing in Grafana.
 */
@Entity({ name: 'sprints' })
export class SprintEntity {
  // ============================
  // Identity
  // ============================

  /**
   * UUID primary key — also used as a correlation ID in server logs.
   * Enables searching `[sprint:{id}]` in Grafana to trace a specific crawl run.
   */
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  // ============================
  // Crawl results
  // ============================

  /** Traffic-light check verdicts (CA, Twitter/X) serialized as JSONB. */
  @Column({ type: 'jsonb' })
  checks!: SprintCheckResult[];

  /** URLs of all pages visited during the crawl. */
  @Column({ type: 'jsonb' })
  pagesVisited!: string[];

  /** True when the website couldn't be reached (DNS failure, timeout, Cloudflare block). */
  @Column({ type: 'boolean', default: false })
  siteUnreachable!: boolean;

  /** Wall-clock duration of the original crawl in milliseconds. */
  @Column({ type: 'real' })
  durationMs!: number;

  /** Top-level error message, e.g. "Token has no website linked". Null on success. */
  @Column({ type: 'varchar', nullable: true })
  error?: string | null;

  /** Domain classification snapshot at the time of the scan. */
  @Column({ type: 'jsonb', nullable: true })
  domainCheckResult?: DomainCheckResult | null;

  // ============================
  // Relations
  // ============================

  /** The token this sprint result belongs to. Cascade-deletes when the token is removed. */
  @ManyToOne(() => TokenEntity, (token) => token.sprints, { onDelete: 'CASCADE' })
  token!: TokenEntity;

  // ============================
  // Timestamps
  // ============================

  @CreateDateColumn({ type: 'timestamptz' })
  readonly createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  readonly updatedAt!: Date;

  // ============================
  // Conversion
  // ============================

  /**
   * Converts this entity into the SprintResult interface sent to the frontend.
   * Requires the parent token entity to be loaded (for `toToken()`).
   */
  toSprintResult(): SprintResult {
    return {
      tokenResult: this.token.toToken(),
      domainCheckResult: this.domainCheckResult ?? null,
      checks: this.checks,
      pagesVisited: this.pagesVisited,
      durationMs: this.durationMs,
      siteUnreachable: this.siteUnreachable,
      error: this.error ?? undefined,
    };
  }
}
