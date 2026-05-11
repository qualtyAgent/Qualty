import axios, { AxiosInstance } from "axios";
import axiosRetry from "axios-retry";

const BASE_URL = "https://public-api.birdeye.so";

// Birdeye free tier (Standard): 1 RPS. Pace at 1100ms for headroom; the
// rate limiter also extends after 429s like the GeckoTerminal client.
const MIN_INTERVAL_MS = 1100;
const DEFAULT_429_COOLDOWN_MS = 30_000;
const MAX_429_RETRIES = 3;

// Birdeye history_price returns at most 1000 items per call regardless of
// the requested window — we walk forward in chunks of (1000 × intervalSeconds)
// to fully cover any verification → now window.
const MAX_ITEMS_PER_CALL = 1000;

export type BirdeyeInterval =
  | "1m" | "3m" | "5m" | "15m" | "30m"
  | "1H" | "2H" | "4H" | "6H" | "8H" | "12H"
  | "1D" | "3D" | "1W" | "1M";

export const intervalToMinutes = (i: BirdeyeInterval): number => {
  const map: Record<BirdeyeInterval, number> = {
    "1m": 1, "3m": 3, "5m": 5, "15m": 15, "30m": 30,
    "1H": 60, "2H": 120, "4H": 240, "6H": 360, "8H": 480, "12H": 720,
    "1D": 1440, "3D": 4320, "1W": 10080, "1M": 43200,
  };
  return map[i];
};

export interface PricePoint {
  /** Unix seconds at the start of this datapoint's window. */
  unixTime: number;
  /** Birdeye-reported USD price for the interval (close-equivalent on `history_price`). */
  value: number;
}

interface HistoryResponse {
  success: boolean;
  data?: {
    items?: Array<{ unixTime: number; value: number; address?: string }>;
  };
  message?: string;
}

export class BirdeyeClient {
  private readonly http: AxiosInstance;
  private nextAvailableAt = 0;

  constructor(apiKey: string) {
    if (!apiKey) {
      throw new Error(
        "BIRDEYE_API_KEY is required. Set it in env: " +
          "`BIRDEYE_API_KEY=xxx npm run analysis:recompute`",
      );
    }
    this.http = axios.create({
      baseURL: BASE_URL,
      timeout: 30_000,
      headers: {
        "X-API-KEY": apiKey,
        "x-chain": "solana",
        Accept: "application/json",
      },
    });
    // axios-retry handles 5xx / network only. 429 is handled below by sleeping
    // the cooldown so we don't amplify rate-limit pressure.
    axiosRetry(this.http, {
      retries: 2,
      retryDelay: (count) => Math.max(3000, axiosRetry.exponentialDelay(count)),
      retryCondition: (err) => {
        if (axiosRetry.isNetworkOrIdempotentRequestError(err)) return true;
        const s = err.response?.status;
        return typeof s === "number" && s >= 500;
      },
    });
  }

  private async rateLimit(): Promise<void> {
    const now = Date.now();
    const wait = Math.max(0, this.nextAvailableAt - now);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    this.nextAvailableAt = Date.now() + MIN_INTERVAL_MS;
  }

  private async executeWith429Cooldown<T>(fn: () => Promise<T>): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 0; attempt <= MAX_429_RETRIES; attempt++) {
      await this.rateLimit();
      try {
        return await fn();
      } catch (err) {
        lastErr = err;
        if (!axios.isAxiosError(err) || err.response?.status !== 429) throw err;
        if (attempt === MAX_429_RETRIES) break;
        const ra = err.response.headers?.["retry-after"];
        const raSec = typeof ra === "string" ? Number(ra) : NaN;
        const cooldown =
          Number.isFinite(raSec) && raSec > 0 ? raSec * 1000 : DEFAULT_429_COOLDOWN_MS;
        console.log(
          `[birdeye] 429 — cooling down ${(cooldown / 1000).toFixed(0)}s (attempt ${attempt + 1}/${MAX_429_RETRIES})`,
        );
        await new Promise((resolve) => setTimeout(resolve, cooldown));
        this.nextAvailableAt = Date.now() + MIN_INTERVAL_MS * 2;
      }
    }
    throw lastErr;
  }

  /**
   * Fetches Birdeye's `history_price` series between `fromTs` and `toTs`.
   * Returns one close-equivalent value per interval.
   *
   * **Caller must pass `addressType: "pair"` and a pool address** when the
   * goal is to read a specific pool (e.g. the PumpSwap pool that GT identified
   * as primary). Passing `addressType: "token"` lets Birdeye pick its own
   * pool, which can land on a stale Raydium pool or a different venue than
   * where the actual trading happens — leading to spurious zero-volume rows.
   *
   * NOTE on granularity: this endpoint reports a single value per interval
   * (close-equivalent), so brief intraday spikes that don't sustain to candle
   * close get missed. The OHLCV endpoint would catch wicks but consumes ~10×
   * the compute-unit quota and runs out fast on free tier.
   *
   * Walks the window forward in 1000-datapoint chunks (Birdeye caps each
   * response).
   */
  async fetchHistory(
    address: string,
    addressType: "token" | "pair",
    interval: BirdeyeInterval,
    fromTs: number,
    toTs: number,
  ): Promise<PricePoint[]> {
    const intervalSec = intervalToMinutes(interval) * 60;
    const chunkSec = MAX_ITEMS_PER_CALL * intervalSec;
    const seen = new Set<number>();
    const points: PricePoint[] = [];

    let cursor = fromTs;
    while (cursor <= toTs) {
      const chunkEnd = Math.min(toTs, cursor + chunkSec - 1);
      const got = await this.executeWith429Cooldown(async () => {
        const res = await this.http.get<HistoryResponse>("/defi/history_price", {
          params: {
            address,
            address_type: addressType,
            type: interval,
            time_from: cursor,
            time_to: chunkEnd,
          },
        });
        if (!res.data.success) return [];
        return res.data.data?.items ?? [];
      });

      for (const item of got) {
        if (seen.has(item.unixTime)) continue;
        seen.add(item.unixTime);
        points.push({ unixTime: item.unixTime, value: item.value });
      }
      cursor = chunkEnd + 1;
    }

    return points.sort((a, b) => a.unixTime - b.unixTime);
  }
}
