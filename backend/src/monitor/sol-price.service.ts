import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

import { CONFIG } from '../config';

/** Binance public API — returns SOL/USDT spot price. No auth required. */
const BINANCE_PRICE_URL = 'https://api.binance.com/api/v3/ticker/price?symbol=SOLUSDT';

/** How often (ms) to refresh the SOL/USD price. */
const REFRESH_INTERVAL_MS = 30_000;

/** Request timeout (ms) for the price API call. */
const FETCH_TIMEOUT_MS = 5_000;

/**
 * Periodically fetches the SOL/USD price from Binance's public API.
 *
 * Polls every 30 seconds and caches the latest price in memory.
 * On fetch failure, the last known price is kept (not reset to null).
 */
@Injectable()
export class SolPriceService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SolPriceService.name);

  /** Current SOL/USD price. Null until the first successful fetch. */
  private price: number | null = null;

  private refreshTimer: ReturnType<typeof setInterval> | null = null;

  async onModuleInit(): Promise<void> {
    if (!CONFIG.monitor.enabled) return;

    await this.fetchPrice();

    this.refreshTimer = setInterval(() => void this.fetchPrice(), REFRESH_INTERVAL_MS);
    this.refreshTimer.unref();

    const priceTag = this.price ? `$${this.price.toFixed(2)}` : 'pending';
    this.logger.log(`SOL price service started (${priceTag}) — refreshing every ${REFRESH_INTERVAL_MS / 1000}s`);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  /** Returns the latest SOL/USD price, or null if not yet available. */
  getPrice(): number | null {
    return this.price;
  }

  /** Fetches the current SOL/USDT price from Binance. */
  private async fetchPrice(): Promise<void> {
    try {
      const response = await fetch(BINANCE_PRICE_URL, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });

      if (!response.ok) {
        this.logger.warn(`Binance API returned ${response.status}`);
        return;
      }

      const json = (await response.json()) as { price?: string };
      const priceStr = json.price;

      if (!priceStr) {
        this.logger.warn('Binance API response missing price field');
        return;
      }

      const parsed = Number(priceStr);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        this.logger.warn(`Invalid SOL price from Binance: ${priceStr}`);
        return;
      }

      this.price = parsed;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Failed to fetch SOL price: ${message}`);
    }
  }
}
