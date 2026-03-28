import { Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, ilike, inArray, or } from 'drizzle-orm';

import { InjectDrizzle } from '../infrastructure/persistence/drizzle.inject';
import { DrizzleDB } from '../infrastructure/persistence/drizzle.provider';
import { tokens } from '../token/token.schema';
import { PaginationParams } from '../types/common';
import { MonitoredTokenStatus } from '../types/monitor-status';
import { MonitoredTokenWithToken } from './monitored-token.converters';
import { monitoredTokens } from './monitored-token.schema';

/** Filter fields for monitored token queries. */
export interface MonitoredTokensFilter {
  status?: MonitoredTokenStatus[];
  search?: string;
  sortBy?: 'detectedAt' | 'updatedAt';
  sortOrder?: 'asc' | 'desc';
}

/** Paginated query result. */
export interface MonitoredTokensPaginated {
  items: MonitoredTokenWithToken[];
  total: number;
}

@Injectable()
export class MonitoredTokenRepository {
  constructor(@InjectDrizzle() private readonly db: DrizzleDB) {}

  /** Creates a new status row for a monitored token (idempotent — no-ops on duplicate). */
  async create(address: string): Promise<void> {
    await this.db
      .insert(monitoredTokens)
      .values({ address, status: MonitoredTokenStatus.Monitoring })
      .onConflictDoNothing({ target: monitoredTokens.address });
  }

  /** Updates the status of a monitored token. */
  async updateStatus(address: string, status: MonitoredTokenStatus): Promise<void> {
    await this.db
      .update(monitoredTokens)
      .set({ status, updatedAt: new Date() })
      .where(eq(monitoredTokens.address, address));
  }

  /** Deletes a monitored token (stale eviction). */
  async remove(address: string): Promise<void> {
    await this.db.delete(monitoredTokens).where(eq(monitoredTokens.address, address));
  }

  /** Returns the current status for a token, or null if not tracked. Lightweight — no joins. */
  async findStatus(address: string): Promise<MonitoredTokenStatus | null> {
    const row = await this.db.query.monitoredTokens.findFirst({
      where: eq(monitoredTokens.address, address),
      columns: { status: true },
    });

    return row?.status ?? null;
  }

  /** Finds a single status row by address with the token relation loaded. */
  async findByAddress(address: string): Promise<MonitoredTokenWithToken | null> {
    const row = await this.db.query.monitoredTokens.findFirst({
      where: eq(monitoredTokens.address, address),
      with: { token: true },
    });

    return row ?? null;
  }

  /**
   * Paginated query — returns tokens with their metadata.
   * Supports multi-status filter, text search (across token fields), and configurable sort.
   */
  async findPaginated(pagination: PaginationParams, filter?: MonitoredTokensFilter): Promise<MonitoredTokensPaginated> {
    const statusCondition =
      filter?.status && filter.status.length > 0 ? inArray(monitoredTokens.status, filter.status) : undefined;

    // Sequential scan — fine at current scale (~300 rows). If this becomes slow at
    // ~50k+ rows, add a pg_trgm GIN index on the searched columns to make ilike use an index scan.
    const searchCondition = filter?.search
      ? or(
          ilike(tokens.symbol, `%${filter.search}%`),
          ilike(tokens.name, `%${filter.search}%`),
          ilike(tokens.address, `%${filter.search}%`),
          ilike(tokens.website, `%${filter.search}%`),
          ilike(tokens.twitterHandle, `%${filter.search}%`),
        )
      : undefined;

    const conditions = and(statusCondition, searchCondition);

    const sortColumn = filter?.sortBy === 'updatedAt' ? monitoredTokens.updatedAt : monitoredTokens.detectedAt;
    const orderBy = filter?.sortOrder === 'asc' ? asc(sortColumn) : desc(sortColumn);

    const [items, [{ total }]] = await Promise.all([
      this.db
        .select()
        .from(monitoredTokens)
        .leftJoin(tokens, eq(monitoredTokens.address, tokens.address))
        .where(conditions)
        .orderBy(orderBy)
        .offset(pagination.page * pagination.limit)
        .limit(pagination.limit)
        .then((rows) =>
          rows.map((r) => ({
            ...r.monitored_tokens,
            token: r.tokens!,
          })),
        ),
      this.db
        .select({ total: count() })
        .from(monitoredTokens)
        .leftJoin(tokens, eq(monitoredTokens.address, tokens.address))
        .where(conditions),
    ]);

    return { items, total };
  }

  /** Finds all active (monitoring) tokens — used to rebuild the trade watchlist on startup. */
  async findActiveForWatchlist(): Promise<MonitoredTokenWithToken[]> {
    const rows = await this.db.query.monitoredTokens.findMany({
      where: eq(monitoredTokens.status, MonitoredTokenStatus.Monitoring),
      with: { token: true },
      orderBy: desc(monitoredTokens.detectedAt),
    });

    return rows;
  }
}
