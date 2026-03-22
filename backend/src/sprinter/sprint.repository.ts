import { Injectable } from '@nestjs/common';
import { desc, eq } from 'drizzle-orm';

import { InjectDrizzle } from '../infrastructure/persistence/drizzle.inject';
import { DrizzleDB } from '../infrastructure/persistence/drizzle.provider';
import { SprintCheckResult } from '../types/sprinter';
import { DomainCheckResult } from '../types/verification-pipeline';
import { SprintRow, SprintWithToken } from './sprint.converters';
import { sprints } from './sprint.schema';

// ============================
// Input types
// ============================

/** Fields needed to persist a new sprint result. */
export interface CreateSprintInput {
  /** Token contract address this sprint belongs to. */
  address: string;
  /** Traffic-light check verdicts (CA, Twitter/X). */
  checks: SprintCheckResult[];
  /** URLs of all pages visited during the crawl. */
  pagesVisited: string[];
  /** Whether the site was unreachable (DNS, timeout, Cloudflare). */
  siteUnreachable: boolean;
  /** Wall-clock crawl duration in milliseconds. */
  durationMs: number;
  /** Domain classification result (null if no website). */
  domainCheckResult: DomainCheckResult | null;
  /** Top-level error message (e.g. "Token has no website"). */
  error?: string;
}

// ============================
// Repository
// ============================

@Injectable()
export class SprintRepository {
  constructor(@InjectDrizzle() private readonly db: DrizzleDB) {}

  /**
   * Finds the most recent sprint result for a token address.
   * Eagerly loads the `token` relation so `toSprintResult()` can
   * convert the token without an extra query.
   * Returns null if no sprint has been cached for this address.
   */
  async findLatestByAddress(address: string): Promise<SprintWithToken | null> {
    const row = await this.db.query.sprints.findFirst({
      where: eq(sprints.tokenAddress, address),
      orderBy: desc(sprints.createdAt),
      with: { token: true },
    });

    return row ?? null;
  }

  /**
   * Persists a new sprint result.
   * Links to the token via the `tokenAddress` FK column.
   */
  async create(input: CreateSprintInput): Promise<SprintRow> {
    const [row] = await this.db
      .insert(sprints)
      .values({
        tokenAddress: input.address,
        checks: input.checks,
        pagesVisited: input.pagesVisited,
        siteUnreachable: input.siteUnreachable,
        durationMs: input.durationMs,
        domainCheckResult: input.domainCheckResult,
        error: input.error ?? null,
      })
      .returning();

    return row;
  }
}
