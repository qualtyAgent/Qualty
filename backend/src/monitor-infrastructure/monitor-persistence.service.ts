import { Injectable, Logger } from '@nestjs/common';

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

const { Monitoring, InQueue, Verifying, VerificationComplete, NoClaims, Failed, TriggerFailed, ServiceError } =
  MonitoredTokenStatus;

/** Valid status transitions — each key maps to the statuses it can transition to. */
const VALID_TRANSITIONS: Record<MonitoredTokenStatus, MonitoredTokenStatus[]> = {
  [Monitoring]: [InQueue, Failed],
  // ServiceError happens only here - it's emitted by stage 2 (claim extraction),
  // which runs while the row is InQueue and before stage 3 ever flips it to Verifying.
  [InQueue]: [Verifying, NoClaims, Failed, TriggerFailed, ServiceError],
  [Verifying]: [VerificationComplete, Failed],
  [VerificationComplete]: [],
  [NoClaims]: [InQueue],
  [Failed]: [InQueue],
  [TriggerFailed]: [InQueue, Verifying, VerificationComplete, NoClaims, Failed],
  [ServiceError]: [InQueue],
};

/** Facade over both monitored-token and daily-stats repositories. */
@Injectable()
export class MonitorPersistenceService {
  private readonly logger = new Logger(MonitorPersistenceService.name);

  constructor(
    private readonly monitoredTokenRepository: MonitoredTokenRepository,
    private readonly monitorDailyStatsRepository: MonitorDailyStatsRepository,
  ) {}

  // ── MonitoredTokenRepository delegates ───────────────────────────

  /** Creates a new status row for a monitored token (idempotent — no-ops on duplicate). */
  async createMonitoredToken(address: string): Promise<void> {
    return this.monitoredTokenRepository.create(address);
  }

  /**
   * Updates the status of a monitored token with transition validation. Returns `true` if the update was applied,
   * `false` if skipped (missing row, already at the target status, or invalid transition).
   *
   * Same-status writes are silently no-op'd rather than warned. Terminal write sites in the pipeline (no_claims,
   * service_error, failed) can be re-entered on `?force=true` rescans or partial-failure retries; treating those as
   * warnings would be log spam. Genuinely invalid transitions (e.g. `verifying → in_queue`) still warn at `warn` level.
   */
  async updateStatus(address: string, status: MonitoredTokenStatus): Promise<boolean> {
    const current = await this.monitoredTokenRepository.findStatus(address);
    if (current === null || current === status) return false;

    const allowed = VALID_TRANSITIONS[current];
    if (!allowed.includes(status)) {
      this.logger.warn(`Invalid transition ${current} → ${status} for ${address} — skipped`);
      return false;
    }

    await this.monitoredTokenRepository.updateStatus(address, status);
    return true;
  }

  /** Deletes a monitored token (stale eviction). */
  async removeMonitoredToken(address: string): Promise<void> {
    return this.monitoredTokenRepository.remove(address);
  }

  /** Finds a single status row by address with the token relation loaded. */
  async findByAddress(address: string): Promise<MonitoredTokenWithToken | null> {
    return this.monitoredTokenRepository.findByAddress(address);
  }

  // TODO: re-think if we need this
  /** Paginated query with optional status filter. */
  async findPaginated(pagination: PaginationParams, filter?: MonitoredTokensFilter): Promise<MonitoredTokensPaginated> {
    return this.monitoredTokenRepository.findPaginated(pagination, filter);
  }

  /** Finds all active (monitoring) tokens — used to rebuild the trade watchlist on startup. */
  async findActiveForWatchlist(): Promise<MonitoredTokenWithToken[]> {
    return this.monitoredTokenRepository.findActiveForWatchlist();
  }

  // ── MonitorDailyStatsRepository delegates ────────────────────────

  /** Upserts a daily stats row — last snapshot wins. */
  async upsertDailyStats(date: string, stats: MonitorStats): Promise<void> {
    return this.monitorDailyStatsRepository.upsert(date, stats);
  }
}
