import { Logger } from '@nestjs/common';
import { Subscription } from 'rxjs';

import { CONFIG } from '../../config';
import { MetricsRecorder } from '../../infrastructure/metrics/metrics';
import { ValkeyService } from '../../infrastructure/valkey/valkey.service';
import {
  McapCacheService,
  MonitorPersistenceService,
  MonitorStatsService,
  toFeedToken,
} from '../../monitor-infrastructure';
import { MONITOR_BROADCAST_CHANNEL, MonitorFeedToken } from '../../types/monitor';
import { MonitoredTokenStatus } from '../../types/monitor-status';
import { MonitorHttpClientService, PipelineTriggerError } from '../monitor-http-client.service';
import { PumpPortalService } from '../pump-portal.service';
import { SolPriceRuntime } from './sol-price.runtime';
import { parseTradeEvent } from './trade-event-parser';

/** In-memory state for a single token being watched for trade activity. */
interface WatchedToken {
  mint: string;
  feedToken: MonitorFeedToken;
  addedAt: number;
  lastTradeAt: number;
  crossedThreshold: boolean;
  lastMarketCapSol: number | null;
}

/** How often (ms) to check for stale tokens that need removal. */
const STALE_CHECK_INTERVAL_MS = 30_000;

/**
 * pump.fun tokens migrate to Raydium at 360 SOL bonding curve completion.
 * We verify tokens that reach 45% of this migration mcap in USD.
 */
const PUMPFUN_MIGRATION_SOL = 360;
const MIGRATION_VERIFY_RATIO = 0.45;

/**
 * Watches trade activity for tokens detected by the monitor.
 *
 * After a token passes the filter, this runtime subscribes to its PumpPortal
 * trade stream for live mcap updates. When a token's USD mcap crosses 45% of
 * pump.fun's migration threshold (360 SOL x SOL price x 0.45), it's marked as
 * having crossed the threshold and unsubscribed from trades.
 *
 * Stale tokens (no trades for N minutes, threshold not crossed) are evicted — deleted
 * from both the watchlist and the DB.
 *
 * Created once on process startup and lives for the process lifetime.
 */
export class TradeWatcherRuntime {
  private readonly logger = new Logger(TradeWatcherRuntime.name);
  private readonly metrics = MetricsRecorder.getInstance();

  /** In-memory watchlist of tokens being tracked for trade activity. */
  private readonly watchlist = new Map<string, WatchedToken>();

  private tradeSubscription: Subscription | null = null;
  private staleTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly pumpPortalService: PumpPortalService,
    private readonly solPriceRuntime: SolPriceRuntime,
    private readonly monitorStatsService: MonitorStatsService,
    private readonly valkey: ValkeyService,
    private readonly mcapCacheService: McapCacheService,
    private readonly monitorPersistenceService: MonitorPersistenceService,
    private readonly monitorHttpClientService: MonitorHttpClientService,
  ) {}

  /** Starts trade watching. Called when the monitor process starts up. */
  start(): void {
    this.logger.log(
      `Trade watcher started — max ${CONFIG.monitor.watchlistMaxSize} tokens, ` +
        `verify at 45% migration mcap, stale after ${CONFIG.monitor.watchlistStaleTtlMinutes}m`,
    );

    this.tradeSubscription = this.pumpPortalService.trade$.subscribe((raw) => void this.handleTrade(raw));

    this.staleTimer = setInterval(() => void this.evictStale(), STALE_CHECK_INTERVAL_MS);
    this.staleTimer.unref();
  }

  /** Rebuilds the watchlist from DB after process restart. */
  async rebuildFromDb(): Promise<void> {
    const active = await this.monitorPersistenceService.findActiveForWatchlist();

    for (const row of active) {
      const feedToken = toFeedToken(row);
      const now = Date.now();
      this.watchlist.set(row.address, {
        mint: row.address,
        feedToken,
        addedAt: row.detectedAt.getTime(),
        lastTradeAt: now,
        crossedThreshold: false,
        lastMarketCapSol: null,
      });
    }

    this.metrics.setMonitorWatchlistSize(this.watchlist.size);

    if (active.length > 0) {
      this.pumpPortalService.subscribeTrades(active.map((e) => e.address));
      this.logger.log(`Rebuilt watchlist from DB — ${active.length} token(s)`);
    }
  }

  /** Adds a token to the watchlist and subscribes to its trade events. */
  watch(token: MonitorFeedToken): void {
    if (this.watchlist.has(token.address)) return;

    void this.evictStale();
    if (this.watchlist.size >= CONFIG.monitor.watchlistMaxSize) void this.evictOldest();

    const now = Date.now();
    this.watchlist.set(token.address, {
      mint: token.address,
      feedToken: token,
      addedAt: now,
      lastTradeAt: now,
      crossedThreshold: false,
      lastMarketCapSol: token.marketCapSol ?? null,
    });

    this.pumpPortalService.subscribeTrades([token.address]);
    this.metrics.setMonitorWatchlistSize(this.watchlist.size);
    this.logger.debug(`Watching ${token.symbol} (${token.address}) — ${this.watchlist.size} tracked`);
  }

  /** Stops trade watching and clears the watchlist. */
  stop(): void {
    if (this.tradeSubscription) {
      this.tradeSubscription.unsubscribe();
      this.tradeSubscription = null;
    }

    if (this.staleTimer) {
      clearInterval(this.staleTimer);
      this.staleTimer = null;
    }

    if (this.watchlist.size > 0) {
      const mints = [...this.watchlist.keys()];
      this.pumpPortalService.unsubscribeTrades(mints);
      this.watchlist.clear();
    }

    this.metrics.setMonitorWatchlistSize(0);
  }

  /** Handles a raw trade event from PumpPortal. */
  private async handleTrade(raw: Record<string, unknown>): Promise<void> {
    const parsed = parseTradeEvent(raw);
    if (!parsed) return;

    const watched = this.watchlist.get(parsed.mint);
    if (!watched) return;

    watched.lastTradeAt = Date.now();

    if (parsed.marketCapSol === null) return;

    // Cache mcap in memory
    watched.lastMarketCapSol = parsed.marketCapSol;

    const solUsd = this.solPriceRuntime.getPrice();
    const marketCapUsd = solUsd !== null ? parsed.marketCapSol * solUsd : null;

    // Cache mcap in Valkey (survives page refresh) + broadcast to all replicas
    await this.mcapCacheService.setMcap(watched.mint, parsed.marketCapSol, marketCapUsd);
    await this.valkey.publish(MONITOR_BROADCAST_CHANNEL, {
      type: 'token_update',
      address: watched.mint,
      marketCapSol: parsed.marketCapSol,
      ...(marketCapUsd !== null && { marketCapUsd }),
    });

    // Check threshold — 45% of pump.fun migration mcap
    if (solUsd === null || watched.crossedThreshold) return;

    const migrationThreshold = PUMPFUN_MIGRATION_SOL * solUsd * MIGRATION_VERIFY_RATIO;
    if (marketCapUsd !== null && marketCapUsd >= migrationThreshold) {
      await this.verifyToken(watched, marketCapUsd);
    }
  }

  /** Token crossed the mcap threshold — trigger the full verification pipeline via HTTP. */
  private async verifyToken(watched: WatchedToken, marketCapUsd: number): Promise<void> {
    watched.crossedThreshold = true;
    this.watchlist.delete(watched.mint);
    this.metrics.setMonitorWatchlistSize(this.watchlist.size);

    this.pumpPortalService.unsubscribeTrades([watched.mint]);

    // Clear cached mcap — no longer tracking trades
    await this.mcapCacheService.removeMcap(watched.mint);

    // Update DB status + increment verified counter + broadcast
    const updated = await this.monitorPersistenceService.updateStatus(watched.mint, MonitoredTokenStatus.InQueue);
    if (updated) {
      await this.monitorStatsService.incrementStat('verifiedCount');
      await this.valkey.publish(MONITOR_BROADCAST_CHANNEL, {
        type: 'status_change',
        address: watched.mint,
        status: 'in_queue',
      });
    }

    this.logger.log(
      `Threshold crossed for ${watched.feedToken.symbol} (${watched.mint}) — ` +
        `mcap: $${Math.round(marketCapUsd).toLocaleString()} — triggering verification pipeline`,
    );

    // Fire the pipeline via HTTP to the API backend
    void this.runPipeline(watched);
  }

  /**
   * Runs the verification pipeline via HTTP and updates monitor status based on the result.
   *
   * Three terminal outcomes are handled here:
   * - Claims extracted → return early; the BullMQ processor will own the rest of the lifecycle.
   * - No claims found → mark `no_claims`.
   * - Upstream service unavailable (e.g. SocialData 402) → mark `service_error` so the badge
   *   reflects the transient outage instead of being mis-bucketed as `no_claims`.
   */
  private async runPipeline(watched: WatchedToken): Promise<void> {
    try {
      const result = await this.monitorHttpClientService.runPipeline(watched.mint, true, true, true);

      // Pipeline was skipped because another run is already in progress — don't touch status
      if (result.skipped) return;

      // Upstream outage detected - mark service_error so the monitor badge stays distinct
      // from a real "no claims" verdict and an operator can retry once credits are refilled.
      if (result.status === 'service_error') {
        const updated = await this.monitorPersistenceService.updateStatus(
          watched.mint,
          MonitoredTokenStatus.ServiceError,
        );
        if (updated) {
          await this.valkey.publish(MONITOR_BROADCAST_CHANNEL, {
            type: 'status_change',
            address: watched.mint,
            status: 'service_error',
          });
          this.logger.warn(
            `Service issue during pipeline for ${watched.feedToken.symbol} (${watched.mint}) - marked as service_error`,
          );
        }
        return;
      }

      // Check if claims were extracted — if not, mark as no_claims
      const hasClaims = result.twitterResult && result.twitterResult.claims.length > 0;
      if (hasClaims) return;

      const updated = await this.monitorPersistenceService.updateStatus(watched.mint, MonitoredTokenStatus.NoClaims);
      if (updated) {
        await this.valkey.publish(MONITOR_BROADCAST_CHANNEL, {
          type: 'status_change',
          address: watched.mint,
          status: 'no_claims',
        });
        this.logger.log(`No claims extracted for ${watched.feedToken.symbol} (${watched.mint}) — marked as no_claims`);
      }
    } catch (error) {
      // PipelineTriggerError = HTTP call failed (network, timeout, 5xx after retries)
      // Other errors = pipeline returned success:false with error details
      const status =
        error instanceof PipelineTriggerError ? MonitoredTokenStatus.TriggerFailed : MonitoredTokenStatus.Failed;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Pipeline failed for ${watched.mint}: ${message}`);

      try {
        const failUpdated = await this.monitorPersistenceService.updateStatus(watched.mint, status);
        if (failUpdated) {
          await this.valkey.publish(MONITOR_BROADCAST_CHANNEL, {
            type: 'status_change',
            address: watched.mint,
            status,
          });
        }
      } catch (statusError) {
        const statusMsg = statusError instanceof Error ? statusError.message : String(statusError);
        this.logger.error(`Failed to update status for ${watched.mint}: ${statusMsg}`);
      }
    }
  }

  /** Removes stale tokens — deletes from DB + broadcasts removal. */
  private async evictStale(): Promise<void> {
    const staleCutoff = Date.now() - CONFIG.monitor.watchlistStaleTtlMinutes * 60 * 1000;

    const toEvict: string[] = [];
    for (const [mint, watched] of this.watchlist) {
      if (watched.crossedThreshold) continue;

      if (watched.lastTradeAt < staleCutoff) toEvict.push(mint);
    }

    if (toEvict.length === 0) return;

    this.pumpPortalService.unsubscribeTrades(toEvict);
    for (const mint of toEvict) {
      this.watchlist.delete(mint);
      await Promise.all([
        this.monitorPersistenceService.removeMonitoredToken(mint),
        this.mcapCacheService.removeMcap(mint),
        this.monitorStatsService.incrementStat('droppedCount'),
      ]);
      await this.valkey.publish(MONITOR_BROADCAST_CHANNEL, { type: 'token_removed', address: mint });
    }

    this.metrics.setMonitorWatchlistSize(this.watchlist.size);
    this.logger.debug(`Removed ${toEvict.length} stale token(s) — ${this.watchlist.size} remaining`);
  }

  /** Evicts the oldest token that has not yet crossed the threshold to make room in the watchlist. */
  private async evictOldest(): Promise<void> {
    let victim: WatchedToken | null = null;

    for (const watched of this.watchlist.values()) {
      if (watched.crossedThreshold) continue;

      if (!victim || watched.addedAt < victim.addedAt) victim = watched;
    }

    if (!victim) return;

    this.pumpPortalService.unsubscribeTrades([victim.mint]);
    this.watchlist.delete(victim.mint);
    await Promise.all([
      this.monitorPersistenceService.removeMonitoredToken(victim.mint),
      this.mcapCacheService.removeMcap(victim.mint),
    ]);
    await this.valkey.publish(MONITOR_BROADCAST_CHANNEL, { type: 'token_removed', address: victim.mint });

    this.metrics.incMonitorWatchlistOverflowEviction();
    this.metrics.setMonitorWatchlistSize(this.watchlist.size);
    this.logger.debug(`Evicted oldest token ${victim.mint} — ${this.watchlist.size} remaining`);
  }
}
