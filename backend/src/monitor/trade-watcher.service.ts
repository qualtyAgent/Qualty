import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';

import { CONFIG } from '../config';
import { MonitorFeedToken } from '../types/monitor';
import { MonitorTokenStatus } from '../types/monitor-status';
import { VerificationPipelineService } from '../verification-pipeline/verification-pipeline.service';
import { MonitorStateService } from './monitor-state.service';
import { MonitorTokenStatusEntity } from './monitor-token-status.entity';
import { MonitorTokenStatusRepository } from './monitor-token-status.repository';
import { PumpPortalService } from './pump-portal.service';
import { SolPriceService } from './sol-price.service';
import { parseTradeEvent } from './trade-event-parser';

/** In-memory state for a single token being watched for trade activity. */
interface WatchedToken {
  mint: string;
  feedToken: MonitorFeedToken;
  addedAt: number;
  lastTradeAt: number;
  verified: boolean;
  lastMarketCapSol: number | null;
}

/** How often (ms) to check for stale tokens that need removal. */
const STALE_CHECK_INTERVAL_MS = 30_000;

/**
 * Watches trade activity for tokens detected by the monitor.
 *
 * After a token passes the filter, this service subscribes to its PumpPortal
 * trade stream for live mcap updates. When the mcap crosses 45% of the migration
 * threshold, the token is marked verified and unsubscribed from trades.
 *
 * Stale tokens (no trades for N minutes, not verified) are evicted — deleted
 * from both the watchlist and the DB.
 */
@Injectable()
export class TradeWatcherService implements OnModuleDestroy {
  private readonly logger = new Logger(TradeWatcherService.name);

  /** In-memory watchlist — only the leader maintains this. */
  private readonly watchlist = new Map<string, WatchedToken>();

  private staleTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly pumpPortal: PumpPortalService,
    private readonly solPrice: SolPriceService,
    private readonly monitorState: MonitorStateService,
    private readonly statusRepo: MonitorTokenStatusRepository,
    private readonly pipeline: VerificationPipelineService,
  ) {}

  /** Starts trade watching. Called by MonitorService when this replica becomes leader. */
  start(): void {
    this.logger.log(
      `Trade watcher started — max ${CONFIG.monitor.watchlistMaxSize} tokens, ` +
        `verify at 45% migration mcap, stale after ${CONFIG.monitor.watchlistStaleTtlMinutes}m`,
    );

    this.pumpPortal.onTrade((raw) => void this.handleTrade(raw));

    this.staleTimer = setInterval(() => void this.evictStale(), STALE_CHECK_INTERVAL_MS);
    this.staleTimer.unref();
  }

  /** Rebuilds the watchlist from DB after leader failover. */
  async rebuildFromDb(): Promise<void> {
    const active = await this.statusRepo.findActiveForWatchlist();

    for (const entity of active) {
      const feedToken = this.entityToFeedToken(entity);
      const now = Date.now();
      this.watchlist.set(entity.address, {
        mint: entity.address,
        feedToken,
        addedAt: entity.detectedAt.getTime(),
        lastTradeAt: now,
        verified: false,
        lastMarketCapSol: null,
      });
    }

    if (active.length > 0) {
      this.pumpPortal.subscribeTrades(active.map((e) => e.address));
      this.logger.log(`Rebuilt watchlist from DB — ${active.length} token(s)`);
    }
  }

  /** Adds a token to the watchlist and subscribes to its trade events. */
  watch(token: MonitorFeedToken): void {
    if (this.watchlist.has(token.address)) return;

    void this.evictStale();
    if (this.watchlist.size >= CONFIG.monitor.watchlistMaxSize) {
      void this.evictOldest();
    }

    const now = Date.now();
    this.watchlist.set(token.address, {
      mint: token.address,
      feedToken: token,
      addedAt: now,
      lastTradeAt: now,
      verified: false,
      lastMarketCapSol: token.marketCapSol ?? null,
    });

    this.pumpPortal.subscribeTrades([token.address]);
    this.logger.debug(`Watching ${token.symbol} (${token.address}) — ${this.watchlist.size} tracked`);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.staleTimer) {
      clearInterval(this.staleTimer);
      this.staleTimer = null;
    }

    if (this.watchlist.size > 0) {
      const mints = [...this.watchlist.keys()];
      this.pumpPortal.unsubscribeTrades(mints);
      this.watchlist.clear();
    }
  }

  /** Handles a raw trade event from PumpPortal. */
  private async handleTrade(raw: Record<string, unknown>): Promise<void> {
    const parsed = parseTradeEvent(raw);
    if (!parsed) return;

    const watched = this.watchlist.get(parsed.mint);
    if (!watched) return;

    watched.lastTradeAt = Date.now();

    if (parsed.marketCapSol !== null) {
      watched.lastMarketCapSol = parsed.marketCapSol;

      const solUsd = this.solPrice.getPrice();
      const marketCapUsd = solUsd !== null ? parsed.marketCapSol * solUsd : null;

      // Cache mcap in Valkey (survives page refresh) + broadcast to all replicas
      await this.monitorState.setMcap(watched.mint, parsed.marketCapSol, marketCapUsd);
      await this.monitorState.publish({
        type: 'token_update',
        address: watched.mint,
        marketCapSol: parsed.marketCapSol,
        ...(marketCapUsd != null && { marketCapUsd }),
      });

      // Check threshold — 45% of pump.fun migration mcap (360 SOL × price × 0.45)
      if (solUsd !== null && !watched.verified) {
        const migrationThreshold = 360 * solUsd * 0.45;
        if (marketCapUsd !== null && marketCapUsd >= migrationThreshold) {
          await this.verifyToken(watched, marketCapUsd);
        }
      }
    }
  }

  /** Token crossed the mcap threshold — trigger the full verification pipeline. */
  private async verifyToken(watched: WatchedToken, marketCapUsd: number): Promise<void> {
    watched.verified = true;

    this.pumpPortal.unsubscribeTrades([watched.mint]);

    // Clear cached mcap — no longer tracking trades
    await this.monitorState.removeMcap(watched.mint);

    // Update DB status to in_queue + increment verified counter + broadcast
    await this.statusRepo.updateStatus(watched.mint, MonitorTokenStatus.InQueue);
    await this.monitorState.incrementStat('verifiedCount');
    await this.monitorState.publish({ type: 'status_change', address: watched.mint, status: 'in_queue' });

    this.logger.log(
      `Threshold crossed for ${watched.feedToken.symbol} (${watched.mint}) — ` +
        `mcap: $${Math.round(marketCapUsd).toLocaleString()} — triggering verification pipeline`,
    );

    // Fire the full pipeline in the background (claim extraction + browser verification).
    // SseContext.sendLog is a no-op outside SSE requests, so this works silently.
    void this.runPipeline(watched);
  }

  /**
   * Runs the verification pipeline and updates monitor status based on the result.
   * If the pipeline returns no claims (community URL, empty account, LLM found nothing),
   * sets status to `no_claims` instead of leaving it stuck at `in_queue`.
   */
  private async runPipeline(watched: WatchedToken): Promise<void> {
    try {
      const result = await this.pipeline.run(watched.mint, true);

      // Check if claims were extracted — if not, mark as no_claims
      const hasClaims = result.twitterResult && result.twitterResult.claims.length > 0;
      if (!hasClaims) {
        await this.statusRepo.updateStatus(watched.mint, MonitorTokenStatus.NoClaims);
        await this.monitorState.publish({ type: 'status_change', address: watched.mint, status: 'no_claims' });
        this.logger.log(`No claims extracted for ${watched.feedToken.symbol} (${watched.mint}) — marked as no_claims`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Pipeline failed for ${watched.mint}: ${message}`);
    }
  }

  /** Removes stale tokens — deletes from DB + broadcasts removal. */
  private async evictStale(): Promise<void> {
    const staleCutoff = Date.now() - CONFIG.monitor.watchlistStaleTtlMinutes * 60 * 1000;
    const toEvict: string[] = [];

    for (const [mint, watched] of this.watchlist) {
      if (watched.verified) continue;
      if (watched.lastTradeAt < staleCutoff) {
        toEvict.push(mint);
      }
    }

    if (toEvict.length === 0) return;

    this.pumpPortal.unsubscribeTrades(toEvict);
    for (const mint of toEvict) {
      this.watchlist.delete(mint);
      await this.statusRepo.remove(mint);
      await this.monitorState.removeMcap(mint);
      await this.monitorState.incrementStat('droppedCount');
      await this.monitorState.publish({ type: 'token_removed', address: mint });
    }

    this.logger.debug(`Removed ${toEvict.length} stale token(s) — ${this.watchlist.size} remaining`);
  }

  /** Evicts the oldest unverified token to make room. */
  private async evictOldest(): Promise<void> {
    let victim: WatchedToken | null = null;

    for (const watched of this.watchlist.values()) {
      if (watched.verified) continue;
      if (!victim || watched.addedAt < victim.addedAt) {
        victim = watched;
      }
    }

    if (!victim) return;

    this.pumpPortal.unsubscribeTrades([victim.mint]);
    this.watchlist.delete(victim.mint);
    await this.statusRepo.remove(victim.mint);
    await this.monitorState.removeMcap(victim.mint);
    await this.monitorState.publish({ type: 'token_removed', address: victim.mint });

    this.logger.debug(`Evicted oldest token ${victim.mint} — ${this.watchlist.size} remaining`);
  }

  /** Converts a status entity to a MonitorFeedToken for the watchlist. */
  private entityToFeedToken(entity: MonitorTokenStatusEntity): MonitorFeedToken {
    return {
      address: entity.address,
      symbol: entity.token.symbol,
      name: entity.token.name,
      image: entity.token.image ?? null,
      twitterUrl: entity.token.twitterUrl ?? null,
      twitterHandle: entity.token.twitterHandle ?? null,
      websiteUrl: entity.token.website ?? '',
      detectedAt: entity.detectedAt.toISOString(),
    };
  }
}
