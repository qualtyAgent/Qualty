import { Injectable } from '@nestjs/common';
import { count, desc, eq } from 'drizzle-orm';

import { InjectDrizzle } from '../infrastructure/persistence/drizzle.inject';
import { DrizzleDB } from '../infrastructure/persistence/drizzle.provider';
import { tokens } from '../token/token.schema';
import { PaginationParams } from '../types/common';
import { MonitoredTokenStatus } from '../types/monitor-status';
import { MonitoredTokenWithToken } from './monitored-token.converters';
import { monitoredTokens } from './monitored-token.schema';

/** Filter fields for monitored token queries. */
export interface MonitoredTokensFilter {
  status?: MonitoredTokenStatus;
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

  // TODO: re-think if we need this
  /**
   * Paginated query — returns tokens with their metadata, filterable by status.
   * Eagerly loads the token relation so the controller can return full token data.
   */
  async findPaginated(pagination: PaginationParams, filter?: MonitoredTokensFilter): Promise<MonitoredTokensPaginated> {
    const conditions = filter?.status ? eq(monitoredTokens.status, filter.status) : undefined;

    const [items, [{ total }]] = await Promise.all([
      this.db
        .select()
        .from(monitoredTokens)
        .leftJoin(tokens, eq(monitoredTokens.address, tokens.address))
        .where(conditions)
        .orderBy(desc(monitoredTokens.detectedAt))
        .offset(pagination.page * pagination.limit)
        .limit(pagination.limit)
        .then((rows) =>
          rows.map((r) => ({
            ...r.monitored_tokens,
            token: r.tokens!,
          })),
        ),
      this.db.select({ total: count() }).from(monitoredTokens).where(conditions),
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
