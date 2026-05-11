import axios, { AxiosInstance } from "axios";
import axiosRetry from "axios-retry";

const COINS_BASE = "https://frontend-api-v3.pump.fun";
const MIN_INTERVAL_MS = 1000;

/**
 * Mcap (USD) at which the monitor triggers a verification — `360 SOL ×
 * SOL_USD × 0.45` per `trade-watcher.runtime.ts`. SOL_USD has hovered near
 * $90 historically when verifications fire, so this rounds to roughly $15K.
 * Used as the constant `mcap_at_start` for pump-only tokens (we don't have
 * historical SOL price to reconstruct the exact threshold per verification).
 */
export const VERIFICATION_TRIGGER_MCAP_USD = 15_000;

export interface PumpFunCoinInfo {
  /** USD market cap at the moment of the most recent trade pump.fun observed. */
  currentMcapUsd: number | null;
  /** All-time-high mcap (USD) pump.fun has recorded for this mint. */
  athMcapUsd: number | null;
  /** Unix milliseconds when the all-time high was reached. */
  athTimestampMs: number | null;
}

export class PumpFunClient {
  private readonly http: AxiosInstance;
  private nextAvailableAt = 0;

  constructor() {
    this.http = axios.create({
      baseURL: COINS_BASE,
      timeout: 20_000,
      headers: {
        Accept: "application/json",
        "User-Agent": "Mozilla/5.0 (analysis-script)",
        Origin: "https://pump.fun",
        Referer: "https://pump.fun/",
      },
    });
    axiosRetry(this.http, {
      retries: 2,
      retryDelay: axiosRetry.exponentialDelay,
      retryCondition: (err) => {
        if (axiosRetry.isNetworkOrIdempotentRequestError(err)) return true;
        const status = err.response?.status;
        return status === 429 || (typeof status === "number" && status >= 500);
      },
    });
  }

  private async rateLimit(): Promise<void> {
    const now = Date.now();
    const wait = Math.max(0, this.nextAvailableAt - now);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    this.nextAvailableAt = Date.now() + MIN_INTERVAL_MS;
  }

  /**
   * Fetches a coin's snapshot from pump.fun. The endpoint returns
   * `ath_market_cap` and `ath_market_cap_timestamp` natively — no derivation
   * needed, no candles fetched. Returns null on miss (404, network, malformed).
   */
  async getCoinInfo(mint: string): Promise<PumpFunCoinInfo | null> {
    try {
      await this.rateLimit();
      const res = await this.http.get<{
        usd_market_cap?: number | null;
        ath_market_cap?: number | null;
        ath_market_cap_timestamp?: number | null;
      }>(`/coins/${mint}`);
      const body = res.data ?? {};
      return {
        currentMcapUsd: numOrNull(body.usd_market_cap),
        athMcapUsd: numOrNull(body.ath_market_cap),
        athTimestampMs: numOrNull(body.ath_market_cap_timestamp),
      };
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 404) return null;
      // Soft-fail: pump.fun's API can flap. Treat as missing data.
      return null;
    }
  }
}

const numOrNull = (v: unknown): number | null => {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return null;
  return v;
};
