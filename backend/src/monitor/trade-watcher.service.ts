import { forwardRef, Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';

import { CONFIG } from '../config';
import { MonitorFeedToken } from '../types/monitor';
import { MonitorGateway } from './monitor.gateway';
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
 * trade stream for live mcap updates. Single threshold at $15K — when crossed,
 * the token is marked verified and unsubscribed from trades.
 *
 * Stale tokens (no trades for N minutes, not verified) are evicted from the
 * watchlist and the frontend feed.
 */
@Injectable()
export class TradeWatcherService implements OnModuleDestroy {
  private readonly logger = new Logger(TradeWatcherService.name);

  /** In-memory watchlist of tokens being tracked for trade activity. */
  private readonly watchlist = new Map<string, WatchedToken>();

  private staleTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly pumpPortal: PumpPortalService,
    @Inject(forwardRef(() => MonitorGateway))
    private readonly gateway: MonitorGateway,
    private readonly solPrice: SolPriceService,
  ) {}

  /** Starts trade watching. Called by MonitorService during init. */
  start(): void {
    this.logger.log(
      `Trade watcher started — max ${CONFIG.monitor.watchlistMaxSize} tokens, ` +
        `verify at 45% migration mcap, stale after ${CONFIG.monitor.watchlistStaleTtlMinutes}m`,
    );

    this.pumpPortal.trade$.subscribe((raw) => void this.handleTrade(raw));

    this.staleTimer = setInterval(() => void this.evictStale(), STALE_CHECK_INTERVAL_MS);
    this.staleTimer.unref();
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

      // Broadcast mcap update to frontend
      this.gateway.broadcastTokenUpdate(watched.mint, parsed.marketCapSol, marketCapUsd);

      // Check threshold — 45% of pump.fun migration mcap (360 SOL × price × 0.45)
      if (solUsd !== null && !watched.verified) {
        const migrationThreshold = 360 * solUsd * 0.45;
        if (marketCapUsd !== null && marketCapUsd >= migrationThreshold) {
          this.verifyToken(watched, marketCapUsd);
        }
      }
    }
  }

  /** Marks a token as verified — crossed the mcap threshold. */
  private verifyToken(watched: WatchedToken, marketCapUsd: number): void {
    watched.verified = true;

    // Unsubscribe from trades — we don't need more data
    this.pumpPortal.unsubscribeTrades([watched.mint]);

    // Notify frontend
    this.gateway.broadcastTokenVerified(watched.mint);

    this.logger.log(
      `Verified ${watched.feedToken.symbol} (${watched.mint}) — mcap: $${Math.round(marketCapUsd).toLocaleString()}`,
    );
  }

  /** Removes tokens with no trades for longer than the stale TTL. */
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
      this.gateway.broadcastTokenRemoved(mint);
    }

    this.logger.debug(`Removed ${toEvict.length} stale token(s) — ${this.watchlist.size} remaining`);
  }

  /** Evicts the oldest unverified token to make room in the watchlist. */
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
    this.gateway.broadcastTokenRemoved(victim.mint);

    this.logger.debug(`Evicted oldest token ${victim.mint} — ${this.watchlist.size} remaining`);
  }
}
