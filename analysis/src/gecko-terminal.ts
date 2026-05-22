import axios, { AxiosInstance } from "axios";
import axiosRetry from "axios-retry";

const BASE_URL = "https://api.geckoterminal.com/api/v2";
const NETWORK = "solana";

// GeckoTerminal public/free tier is 30 req/min. Pace at 6s (10 req/min) — well
// under the limit so an ambient cooldown from a prior burst can recover.
const MIN_INTERVAL_MS = 6_000;

// Default cooldown when we hit 429 and the response has no Retry-After header.
const DEFAULT_429_COOLDOWN_MS = 90_000;

// We retry up to this many times on 429 inside the client (sleeping the
// cooldown between attempts) before surfacing as a hard error to the caller.
const MAX_429_RETRIES = 3;

export interface PoolSummary {
  poolAddress: string;
  /** GeckoTerminal `dex` field — `pumpswap`, `pump-fun`, `raydium`, `meteora`, etc. */
  dex: string | null;
  reserveUsd: number;
  baseTokenPriceUsd: number | null;
  fdvUsd: number | null;
  marketCapUsd: number | null;
}

// Pool venues we prefer in order. Pump.fun graduated tokens trade on PumpSwap
// post-March-2025; that's where post-migration price discovery happens. Tokens
// also have a `pump-fun` bonding-curve pool which we de-prefer (lower-quality
// pricing once migration completes).
const DEX_PREFERENCE: Record<string, number> = {
  pumpswap: 0,
  raydium: 1,
  "raydium-clmm": 1,
  meteora: 2,
  orca: 3,
  "pump-fun": 9, // bonding curve — last resort
};

export type OhlcvCandle = [
  timestamp: number, // unix seconds
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number,
];

export class GeckoTerminalClient {
  private readonly http: AxiosInstance;
  private nextAvailableAt = 0;

  constructor() {
    this.http = axios.create({
      baseURL: BASE_URL,
      timeout: 30_000,
      headers: { Accept: "application/json;version=20230302" },
    });
    // axios-retry handles ONLY network errors and 5xx — NOT 429. Retrying 429
    // immediately would just amplify the rate limit. 429 is handled in
    // `executeWith429Cooldown` below by sleeping the cooldown instead.
    axiosRetry(this.http, {
      retries: 2,
      retryDelay: (count) => Math.max(5000, axiosRetry.exponentialDelay(count)),
      retryCondition: (err) => {
        if (axiosRetry.isNetworkOrIdempotentRequestError(err)) return true;
        const status = err.response?.status;
        return typeof status === "number" && status >= 500;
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
   * Wraps a single HTTP call with rate-limit pacing AND in-place 429 retries.
   * On 429, sleeps `Retry-After` seconds (if the server provided it) or the
   * default cooldown, then retries the same call up to `MAX_429_RETRIES`
   * times. Each retry also bumps `nextAvailableAt` so subsequent calls space
   * out further. After the final retry, the 429 is thrown to the caller.
   */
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
          `[gecko_terminal] 429 — cooling down ${(cooldown / 1000).toFixed(0)}s (attempt ${attempt + 1}/${MAX_429_RETRIES})`,
        );
        await new Promise((resolve) => setTimeout(resolve, cooldown));
        // Slow subsequent calls further to give the rate limit room to recover.
        this.nextAvailableAt = Date.now() + MIN_INTERVAL_MS * 2;
      }
    }
    throw lastErr;
  }

  /**
   * Returns the most-liquid pool for a Solana mint, or null if no pool exists
   * (typical for tokens still on the pump.fun bonding curve). Returns null on
   * 404 — never throws for "missing" since that's a normal outcome.
   */
  async topPoolForToken(mint: string): Promise<PoolSummary | null> {
    return this.executeWith429Cooldown(async () => {
      try {
        const res = await this.http.get<{
          data: Array<{
            id: string;
            relationships?: { dex?: { data?: { id?: string } } };
            attributes: {
              address: string;
              reserve_in_usd?: string;
              reserve_usd?: string;
              base_token_price_usd?: string;
              fdv_usd?: string;
              market_cap_usd?: string | null;
            };
          }>;
        }>(`/networks/${NETWORK}/tokens/${mint}/pools`);
        const pools = res.data.data ?? [];
        if (pools.length === 0) return null;
        const summaries: PoolSummary[] = pools.map((p) => {
          const a = p.attributes;
          return {
            poolAddress: a.address,
            dex: p.relationships?.dex?.data?.id ?? null,
            reserveUsd: parseFloatOrZero(a.reserve_in_usd ?? a.reserve_usd),
            baseTokenPriceUsd: parseFloatOrNull(a.base_token_price_usd),
            fdvUsd: parseFloatOrNull(a.fdv_usd),
            marketCapUsd: parseFloatOrNull(a.market_cap_usd ?? null),
          };
        });
        // Sort by DEX preference first (pumpswap > raydium > others > pump-fun
        // bonding curve), then by reserve as a tiebreaker. Ensures we pick the
        // venue where post-migration price discovery actually happens.
        summaries.sort((a, b) => {
          const ap = DEX_PREFERENCE[a.dex ?? ""] ?? 5;
          const bp = DEX_PREFERENCE[b.dex ?? ""] ?? 5;
          if (ap !== bp) return ap - bp;
          return b.reserveUsd - a.reserveUsd;
        });
        return summaries[0] ?? null;
      } catch (err) {
        if (axios.isAxiosError(err) && err.response?.status === 404) return null;
        throw err;
      }
    });
  }

  /**
   * Daily OHLCV in USD. The free tier rejects `before_timestamp` with 401, so
   * this method returns the most recent `limit` candles (typical low-liquidity
   * tokens get 60–200 days of data, not the full 1000-candle theoretical max).
   * Order is **not guaranteed** by the response — caller must sort. Daily
   * granularity is sufficient for the mcap-at-start / ATH-after analysis —
   * memecoins move orders of magnitude in a day so sub-day precision adds
   * noise, not signal.
   */
  async dailyOhlcv(poolAddress: string, limit = 1000): Promise<OhlcvCandle[]> {
    return this.executeWith429Cooldown(async () => {
      const res = await this.http.get<{
        data: { attributes: { ohlcv_list: OhlcvCandle[] } };
      }>(`/networks/${NETWORK}/pools/${poolAddress}/ohlcv/day`, {
        params: { aggregate: 1, limit, currency: "usd" },
      });
      return res.data.data?.attributes?.ohlcv_list ?? [];
    });
  }
}

const parseFloatOrZero = (v: string | null | undefined): number => {
  const n = v == null ? NaN : parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};

const parseFloatOrNull = (v: string | null | undefined): number | null => {
  if (v == null) return null;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
};
