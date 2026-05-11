import axios from "axios";

const COINGECKO_BASE = "https://api.coingecko.com/api/v3";

export interface SolPricePoint {
  unixMs: number;
  usd: number;
}
export type SolPriceSeries = SolPricePoint[];

/**
 * One CoinGecko `/coins/solana/market_chart/range` call. For ranges < 90 days
 * CoinGecko returns hourly samples; for longer it returns daily. Either way
 * we get a sorted ascending series of [timestampMs, priceUsd] tuples.
 *
 * Free tier: ~10–30 req/min. We make exactly one call per refresh run, so
 * rate limiting isn't a concern.
 */
export const fetchSolPriceHistory = async (
  fromUnix: number,
  toUnix: number,
): Promise<SolPriceSeries> => {
  const res = await axios.get<{ prices: Array<[number, number]> }>(
    `${COINGECKO_BASE}/coins/solana/market_chart/range`,
    {
      params: { vs_currency: "usd", from: fromUnix, to: toUnix },
      timeout: 30_000,
      headers: { Accept: "application/json" },
    },
  );
  return res.data.prices.map(([ts, price]) => ({ unixMs: ts, usd: price }));
};

/**
 * Returns the SOL/USD price closest in time to `atUnixMs` from a sorted
 * ascending series. Throws if the series is empty.
 *
 * Uses binary search + closer-of-two-neighbors. For our 60–90 day windows
 * with hourly granularity, "closest" is at worst 30 min off.
 */
export const lookupSolPrice = (series: SolPriceSeries, atUnixMs: number): number => {
  if (series.length === 0) {
    throw new Error("lookupSolPrice called with empty series");
  }
  let lo = 0;
  let hi = series.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (series[mid].unixMs < atUnixMs) lo = mid + 1;
    else hi = mid;
  }
  const after = series[lo];
  const before = lo > 0 ? series[lo - 1] : after;
  return Math.abs(before.unixMs - atUnixMs) < Math.abs(after.unixMs - atUnixMs)
    ? before.usd
    : after.usd;
};
