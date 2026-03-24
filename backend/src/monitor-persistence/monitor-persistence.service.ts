import { Injectable } from '@nestjs/common';

import { PaginationParams } from '../types/common';
import { MonitorStats } from '../types/monitor';
import { MonitoredTokenStatus } from '../types/monitor-status';
import { MonitorDailyStatsRepository } from './monitor-daily-stats.repository';
import { MonitoredTokenWithToken } from './monitored-token.converters';
import {
  MonitoredTokenRepository,
  MonitoredTokensFilter,
  MonitoredTokensPaginated,
} from './monitored-token.repository';

/** Facade over both monitored-token and daily-stats repositories. */
@Injectable()
export class MonitorPersistenceService {
  constructor(
    private readonly monitoredTokenRepository: MonitoredTokenRepository,
    private readonly monitorDailyStatsRepository: MonitorDailyStatsRepository,
  ) {}

  // ── MonitoredTokenRepository delegates ───────────────────────────

  /** Creates a new status row for a monitored token (idempotent — no-ops on duplicate). */
  async createMonitoredToken(address: string): Promise<void> {
    return this.monitoredTokenRepository.create(address);
  }

  /** Updates the status of a monitored token. */
  async updateStatus(address: string, status: MonitoredTokenStatus): Promise<void> {
    return this.monitoredTokenRepository.updateStatus(address, status);
  }

  /** Deletes a monitored token (stale eviction). */
  async removeMonitoredToken(address: string): Promise<void> {
    return this.monitoredTokenRepository.remove(address);
  }

  /** Finds a single status row by address with the token relation loaded. */
  async findByAddress(address: string): Promise<MonitoredTokenWithToken | null> {
    return this.monitoredTokenRepository.findByAddress(address);
  }

  /** Paginated query with optional status filter. */
  async findPaginated(pagination: PaginationParams, filter?: MonitoredTokensFilter): Promise<MonitoredTokensPaginated> {
    return this.monitoredTokenRepository.findPaginated(pagination, filter);
  }

  /** Finds all active (monitoring) tokens — for leader failover trade watchlist rebuild. */
  async findActiveForWatchlist(): Promise<MonitoredTokenWithToken[]> {
    return this.monitoredTokenRepository.findActiveForWatchlist();
  }

  // ── MonitorDailyStatsRepository delegates ────────────────────────

  /** Upserts a daily stats row — last snapshot wins. */
  async upsertDailyStats(date: string, stats: MonitorStats): Promise<void> {
    return this.monitorDailyStatsRepository.upsert(date, stats);
  }
}
