// Fills in `minutes_above_34k` for cached gecko_terminal rows by querying
// Birdeye's history_price endpoint. Idempotent: only processes rows where
// the column is currently NULL. Run after `analysis:backfill` (or any time
// after, on a fresh machine — the backfill cache is the only requirement).

import { BirdeyeClient, BirdeyeInterval, PricePoint, intervalToMinutes } from "./birdeye";
import { openSqlite } from "./db";

// Pump.fun migration completes when 360 SOL fills the bonding curve. The
// migration mcap is therefore `360 × SOL_USD` at the verification's date —
// not a fixed dollar amount. We compute it per-row using
// `sol_price_usd_at_verification` populated by `refresh-derived`. If that
// column is null (refresh hasn't run), we fall back to a rough $34K constant.
const MIGRATION_THRESHOLD_FACTOR = 360;
const FALLBACK_MIGRATION_MCAP_USD = 34_000;

const migrationThreshold = (solPriceUsd: number | null): number =>
  solPriceUsd != null && solPriceUsd > 0
    ? MIGRATION_THRESHOLD_FACTOR * solPriceUsd
    : FALLBACK_MIGRATION_MCAP_USD;

const VALID_INTERVALS: BirdeyeInterval[] = [
  "1m", "3m", "5m", "15m", "30m",
  "1H", "2H", "4H", "6H", "8H", "12H",
  "1D", "3D", "1W", "1M",
];

const parseInterval = (raw: string | undefined): BirdeyeInterval => {
  const v = (raw ?? "15m").trim();
  if (!VALID_INTERVALS.includes(v as BirdeyeInterval)) {
    throw new Error(
      `BIRDEYE_INTERVAL must be one of: ${VALID_INTERVALS.join(", ")} (got "${v}")`,
    );
  }
  return v as BirdeyeInterval;
};

const fmtDuration = (minutes: number): string => {
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  return `${d}d ${h}h`;
};

interface PendingRow {
  verification_id: number;
  token_address: string;
  symbol: string | null;
  supply: number;
  verification_started_at: string;
  ath_mcap_usd: number | null;
  sol_price_usd_at_verification: number | null;
  pool_address: string | null;
}

const fmtUsd = (n: number | null): string => {
  if (n == null || !Number.isFinite(n)) return "?";
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
};

const main = async (): Promise<void> => {
  const apiKey = process.env.BIRDEYE_API_KEY;
  if (!apiKey) {
    console.error(
      "BIRDEYE_API_KEY is not set.\n" +
        "Set it inline: BIRDEYE_API_KEY=xxx npm run analysis:recompute\n" +
        "Or export it: export BIRDEYE_API_KEY=xxx",
    );
    process.exit(2);
  }
  const interval = parseInterval(process.env.BIRDEYE_INTERVAL);
  const intervalMin = intervalToMinutes(interval);
  console.log(`[recompute] interval=${interval} (${intervalMin}m per datapoint)`);
  console.log(`[recompute] threshold=${MIGRATION_THRESHOLD_FACTOR} × SOL_USD per token (fallback $${FALLBACK_MIGRATION_MCAP_USD.toLocaleString()} if SOL price missing)\n`);

  const db = openSqlite();
  const pending = db
    .prepare(
      `SELECT verification_id, token_address, symbol, supply, verification_started_at,
              ath_mcap_usd, sol_price_usd_at_verification, pool_address
       FROM mcap_snapshots
       WHERE data_source = 'gecko_terminal'
         AND minutes_above_34k IS NULL
         AND supply IS NOT NULL`,
    )
    .all() as PendingRow[];

  // Short-circuit: tokens whose post-verification ATH never crossed the
  // (per-token) migration threshold can't have any minutes above it. Persist
  // 0 directly so we don't burn Birdeye quota on a known-zero answer.
  const skippableAth = pending.filter(
    (r) =>
      r.ath_mcap_usd != null &&
      r.ath_mcap_usd < migrationThreshold(r.sol_price_usd_at_verification),
  );
  const fetchable = pending.filter(
    (r) =>
      r.ath_mcap_usd == null ||
      r.ath_mcap_usd >= migrationThreshold(r.sol_price_usd_at_verification),
  );

  console.log(
    `[recompute] rows pending: ${pending.length} ` +
      `(skip via ATH<threshold: ${skippableAth.length}, ` +
      `Birdeye fetches needed: ${fetchable.length})\n`,
  );
  if (pending.length === 0) {
    db.close();
    console.log("nothing to do.");
    return;
  }

  const update = db.prepare(
    `UPDATE mcap_snapshots
       SET minutes_above_34k        = ?,
           streak_minutes_above_34k = ?,
           phases_above_34k         = ?,
           birdeye_max_mcap_usd     = ?
     WHERE verification_id = ?`,
  );

  // Fast path — record 0 for tokens we know never crossed threshold.
  // birdeye_max stays NULL: we didn't fetch, so we don't know the exact peak.
  for (const row of skippableAth) {
    update.run(0, 0, 0, null, row.verification_id);
  }
  if (skippableAth.length > 0) {
    console.log(`[recompute] persisted minutes/streak/phases = 0 for ${skippableAth.length} sub-threshold tokens\n`);
  }

  if (fetchable.length === 0) {
    db.close();
    console.log("[recompute] done — no Birdeye calls needed.");
    return;
  }

  const birdeye = new BirdeyeClient(apiKey);
  const nowSec = Math.floor(Date.now() / 1000);
  let processed = 0;
  let errors = 0;
  let totalAboveMin = 0;
  let totalPhases = 0;

  for (const row of fetchable) {
    const tag = `[${++processed}/${fetchable.length}] ${row.token_address}${row.symbol ? ` (${row.symbol})` : ""} (ATH ${fmtUsd(row.ath_mcap_usd)})`;
    const fromSec = Math.floor(new Date(row.verification_started_at).getTime() / 1000);

    try {
      // Prefer querying by pool address (PumpSwap pool stored at backfill
      // time) so Birdeye returns data from the actual trading venue, not
      // whatever pool Birdeye picks for the token. Fall back to mint if no
      // pool was cached.
      const queryAddress = row.pool_address ?? row.token_address;
      const queryType: "token" | "pair" = row.pool_address ? "pair" : "token";
      const rawPoints = await birdeye.fetchHistory(
        queryAddress,
        queryType,
        interval,
        fromSec,
        nowSec,
      );
      // Birdeye returns USD prices for `address_type=token` and quote-token
      // prices (SOL for pump.fun pools) for `address_type=pair`. Convert
      // pair-denominated prices using the stored SOL/USD at verification —
      // good enough as a flat multiplier since SOL doesn't typically move
      // by orders of magnitude during a token's tradeable lifetime.
      const solUsd = row.sol_price_usd_at_verification;
      const points =
        queryType === "pair" && solUsd != null && solUsd > 0
          ? rawPoints.map((p) => ({ unixTime: p.unixTime, value: p.value * solUsd }))
          : rawPoints;
      const threshold = migrationThreshold(row.sol_price_usd_at_verification);
      const m = computeDurationMetrics(points, row.supply, threshold, intervalMin);
      update.run(m.totalMinutes, m.streakMinutes, m.phases, m.maxMcapUsd, row.verification_id);
      totalAboveMin += m.totalMinutes;
      totalPhases += m.phases;
      console.log(
        `${tag} ✓ ${points.length} pts | total=${fmtDuration(m.totalMinutes)} | streak=${fmtDuration(m.streakMinutes)} | phases=${m.phases}`,
      );
    } catch (err) {
      errors += 1;
      const msg = err instanceof Error ? err.message : String(err);
      console.log(`${tag} ! error ${msg.slice(0, 140)}`);
    }
  }

  db.close();

  console.log(`\n[recompute] done.`);
  console.log(`  zero by ATH check:  ${skippableAth.length}`);
  console.log(`  birdeye processed:  ${processed - errors}/${fetchable.length}`);
  console.log(`  errors:             ${errors}`);
  console.log(`  total cumulative time-above-threshold: ${fmtDuration(totalAboveMin)}`);
  console.log(`  total phases observed:                 ${totalPhases}`);
};

interface DurationMetrics {
  /** Cumulative minutes spent above the threshold (across all phases). */
  totalMinutes: number;
  /** Longest contiguous run of consecutive above-threshold datapoints, in minutes. */
  streakMinutes: number;
  /** Number of distinct above-threshold runs (phases) separated by ≥1 below-threshold datapoint. */
  phases: number;
  /** Maximum mcap (price × supply) Birdeye observed in the window. */
  maxMcapUsd: number;
}

/**
 * Single pass over Birdeye points. Computes:
 *  - duration metrics against the threshold (total / longest streak / phases)
 *  - the maximum mcap Birdeye actually observed (= "Raydium ATH")
 *
 * The max-mcap is independent of the threshold and tells us what the
 * highest sustained-on-Raydium peak was. Useful for comparison against
 * pump.fun's `ath_market_cap` which can include bonding-curve activity
 * Birdeye never sees.
 */
const computeDurationMetrics = (
  points: PricePoint[],
  supply: number,
  thresholdUsd: number,
  intervalMin: number,
): DurationMetrics => {
  let totalPoints = 0;
  let currentRun = 0;
  let longestRun = 0;
  let phases = 0;
  let inPhase = false;
  let maxMcap = 0;

  for (const p of points) {
    const mcap = p.value * supply;
    if (mcap > maxMcap) maxMcap = mcap;

    // Threshold check uses Birdeye's reported value (close-equivalent at the
    // chosen granularity). Brief intraday peaks that don't sustain to close
    // are missed; the gap is exposed by birdeye_max vs ath_mcap in render.
    const above = mcap > thresholdUsd;
    if (above) {
      if (!inPhase) {
        phases += 1;
        inPhase = true;
      }
      currentRun += 1;
      if (currentRun > longestRun) longestRun = currentRun;
      totalPoints += 1;
    } else {
      inPhase = false;
      currentRun = 0;
    }
  }

  return {
    totalMinutes: totalPoints * intervalMin,
    streakMinutes: longestRun * intervalMin,
    phases,
    maxMcapUsd: maxMcap,
  };
};

void (async () => {
  try {
    await main();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`\n[recompute] FATAL: ${msg}`);
    process.exit(1);
  }
})();
