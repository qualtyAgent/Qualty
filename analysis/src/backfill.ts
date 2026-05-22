import { McapSnapshotRow, listExistingVerificationIds, openSqlite, upsertSnapshot } from "./db";
import { fetchVerifications, VerificationRow } from "./fetch-verdicts";
import { GeckoTerminalClient, OhlcvCandle, PoolSummary } from "./gecko-terminal";
import { PumpFunClient, VERIFICATION_TRIGGER_MCAP_USD } from "./pump-fun-fallback";

// Verification fires while the token is still on pump.fun's bonding curve, at
// the monitor's `360 SOL × SOL_USD × 0.45` trigger threshold (~$15K). GeckoTerminal
// pools only start tracking *after* migration to Raydium, so GT's earliest candle
// reflects the migration mcap (~$34K typical), not the verification mcap. We therefore
// always use the constant for mcap_at_start, regardless of which provider gives us ATH.

type SnapshotInsert = Omit<McapSnapshotRow, "backfilled_at">;

interface PoolWithOhlcv {
  pool: PoolSummary;
  candles: OhlcvCandle[]; // sorted ascending by ts
}

type GeckoOutcome =
  | { kind: "ok"; row: SnapshotInsert }
  | { kind: "no_pool" }
  | { kind: "no_supply" }
  | { kind: "no_post_verification_data" };

const toUnixSeconds = (d: Date): number => Math.floor(d.getTime() / 1000);

const sortAscByTs = (candles: OhlcvCandle[]): OhlcvCandle[] =>
  [...candles].sort((a, b) => a[0] - b[0]);

interface DerivedAth {
  athPrice: number;
  athTs: number;
}

const SECONDS_IN_DAY = 86_400;

/**
 * Highest `high` over GT candles whose time window overlaps with `[startedAt, ∞)`.
 * Daily candles are timestamped at the *start* of the day (00:00 UTC), so a
 * verification at 16:06 UTC needs the day-of candle included — its 00:00→23:59
 * window straddles the verification. The rule `ts + 86400 > startedAt`
 * captures this, plus naturally includes every candle that starts after
 * verification (typical for tokens that migrated post-verification — GT only
 * starts tracking after migration, so all its candles are post-verification).
 *
 * Returns null only if GT has no overlapping/post-verification candles at all,
 * which would mean every candle's window ends before verification — caller
 * falls back to pump.fun's native ATH.
 */
const deriveAth = (candles: OhlcvCandle[], startedAt: number): DerivedAth | null => {
  if (candles.length === 0) return null;
  let athPrice = -Infinity;
  let athTs = 0;
  for (const c of candles) {
    if (c[0] + SECONDS_IN_DAY <= startedAt) continue;
    if (c[2] <= 0) continue; // ignore degenerate/empty candles
    if (c[2] > athPrice) {
      athPrice = c[2];
      athTs = c[0];
    }
  }
  if (athPrice === -Infinity) return null;
  return { athPrice, athTs };
};

const deriveSupplyFromPool = (pool: PoolSummary): number | null => {
  if (
    pool.fdvUsd != null &&
    pool.baseTokenPriceUsd != null &&
    pool.baseTokenPriceUsd > 0
  ) {
    const supply = pool.fdvUsd / pool.baseTokenPriceUsd;
    return Number.isFinite(supply) && supply > 0 ? supply : null;
  }
  return null;
};

const tryGecko = async (
  v: VerificationRow,
  cache: Map<string, PoolWithOhlcv | null>,
  gecko: GeckoTerminalClient,
): Promise<GeckoOutcome> => {
  let entry = cache.get(v.token_address);
  if (entry === undefined) {
    const pool = await gecko.topPoolForToken(v.token_address);
    if (!pool) {
      cache.set(v.token_address, null);
      return { kind: "no_pool" };
    }
    const candles = sortAscByTs(await gecko.dailyOhlcv(pool.poolAddress, 1000));
    entry = { pool, candles };
    cache.set(v.token_address, entry);
  }
  if (entry === null) return { kind: "no_pool" };

  const { pool, candles } = entry;
  const supply = deriveSupplyFromPool(pool);
  if (supply == null) return { kind: "no_supply" };

  const startedAt = toUnixSeconds(v.verification_started_at);
  const ath = deriveAth(candles, startedAt);
  if (!ath) return { kind: "no_post_verification_data" };

  return {
    kind: "ok",
    row: {
      verification_id: v.verification_id,
      token_address: v.token_address,
      symbol: v.symbol,
      verification_started_at: v.verification_started_at.toISOString(),
      data_source: "gecko_terminal",
      pool_address: pool.poolAddress,
      supply,
      supply_source: "derived_from_fdv",
      // Verification fires on the bonding curve at the monitor trigger threshold,
      // before GT starts tracking the token. Hardcoding to the trigger constant
      // is more accurate than reading GT's first candle (which represents the
      // post-migration price, not the verification price).
      price_at_start_usd: null,
      mcap_at_start_usd: VERIFICATION_TRIGGER_MCAP_USD,
      ath_price_usd: ath.athPrice,
      ath_mcap_usd: ath.athPrice * supply,
      ath_reached_at: new Date(ath.athTs * 1000).toISOString(),
      // Populated separately by `recompute-duration.ts` via Birdeye.
      minutes_above_34k: null,
      streak_minutes_above_34k: null,
      phases_above_34k: null,
      // Populated by `refresh-derived.ts` (CoinGecko + pump.fun).
      sol_price_usd_at_verification: null,
      ath_source: "gecko_terminal",
      birdeye_max_mcap_usd: null,
      error_message: null,
    },
  };
};

/**
 * Pump-only path: assume mcap-at-start is the verification trigger threshold
 * (~$15K — set by the monitor's `360 SOL × SOL_USD × 0.45` rule). Use
 * pump.fun's native `ath_market_cap` for ATH. Flags an `ath_predates_verification`
 * warning when the ATH timestamp is before verification — the row is still
 * persisted so the user can see the count.
 */
const buildPumpFunRow = (v: VerificationRow, info: {
  athMcapUsd: number | null;
  athTimestampMs: number | null;
}): SnapshotInsert => {
  const verificationStartedMs = v.verification_started_at.getTime();
  const athPredatesVerification =
    info.athTimestampMs != null && info.athTimestampMs < verificationStartedMs;

  const errorParts: string[] = [];
  if (info.athMcapUsd == null) errorParts.push("pump_fun_no_ath");
  if (athPredatesVerification) errorParts.push("ath_predates_verification");
  const errorMessage = errorParts.length > 0 ? errorParts.join(",") : null;

  return {
    verification_id: v.verification_id,
    token_address: v.token_address,
    symbol: v.symbol,
    verification_started_at: v.verification_started_at.toISOString(),
    data_source: "pump_fun_native",
    pool_address: null,
    supply: null,
    supply_source: "verification_threshold_constant",
    price_at_start_usd: null,
    mcap_at_start_usd: VERIFICATION_TRIGGER_MCAP_USD,
    ath_price_usd: null,
    ath_mcap_usd: info.athMcapUsd,
    ath_reached_at:
      info.athTimestampMs != null ? new Date(info.athTimestampMs).toISOString() : null,
    minutes_above_34k: null,
    streak_minutes_above_34k: null,
    phases_above_34k: null,
    sol_price_usd_at_verification: null,
    ath_source: "pump_fun_native",
    birdeye_max_mcap_usd: null,
    error_message: errorMessage,
  };
};

const buildEmptyRow = (v: VerificationRow, errorMessage: string): SnapshotInsert => ({
  verification_id: v.verification_id,
  token_address: v.token_address,
  symbol: v.symbol,
  verification_started_at: v.verification_started_at.toISOString(),
  data_source: "none",
  pool_address: null,
  supply: null,
  supply_source: null,
  price_at_start_usd: null,
  mcap_at_start_usd: null,
  ath_price_usd: null,
  ath_mcap_usd: null,
  ath_reached_at: null,
  minutes_above_34k: null,
  streak_minutes_above_34k: null,
  phases_above_34k: null,
  sol_price_usd_at_verification: null,
  ath_source: null,
  birdeye_max_mcap_usd: null,
  error_message: errorMessage,
});

interface BackfillStats {
  total: number;
  fromGecko: number;
  fromPumpFunNative: number;
  athPredatesVerification: number;
  noData: number;
  skippedDuplicateError: number;
}

const main = async (): Promise<void> => {
  const db = openSqlite();
  console.log(`[backfill] opened sqlite at ${db.name}`);

  const existing = listExistingVerificationIds(db);
  console.log(`[backfill] existing snapshots: ${existing.size}`);

  console.log(`[backfill] fetching verification list from prod...`);
  const verifications = await fetchVerifications();
  console.log(`[backfill] verifications fetched: ${verifications.length}`);

  const todo = verifications.filter((v) => !existing.has(v.verification_id));
  console.log(`[backfill] to process this run: ${todo.length}\n`);

  const gecko = new GeckoTerminalClient();
  const pump = new PumpFunClient();
  const poolCache = new Map<string, PoolWithOhlcv | null>();
  // Tokens whose GT/pump fetch threw a transient error this run. Subsequent
  // verifications of the same token in this run are short-circuited so we
  // don't 429 ourselves on every duplicate. They get persisted with an
  // 'error: ...' message so they retry on the next backfill run.
  const erroredTokens = new Map<string, string>();
  const stats: BackfillStats = {
    total: todo.length,
    fromGecko: 0,
    fromPumpFunNative: 0,
    athPredatesVerification: 0,
    noData: 0,
    skippedDuplicateError: 0,
  };

  for (let i = 0; i < todo.length; i++) {
    const v = todo[i];
    const tag = `[${i + 1}/${todo.length}] ${v.token_address}${v.symbol ? ` (${v.symbol})` : ""}`;

    const priorError = erroredTokens.get(v.token_address);
    if (priorError) {
      upsertSnapshot(db, buildEmptyRow(v, `error: skipped (${priorError})`));
      stats.skippedDuplicateError += 1;
      console.log(`${tag} ↷ skipped — earlier verification of same token errored this run`);
      continue;
    }

    try {
      const outcome = await tryGecko(v, poolCache, gecko);

      if (outcome.kind === "ok") {
        upsertSnapshot(db, outcome.row);
        stats.fromGecko += 1;
        console.log(
          `${tag} ✓ gecko mcap_start=$${formatUsd(outcome.row.mcap_at_start_usd)} ath=$${formatUsd(outcome.row.ath_mcap_usd)}`,
        );
        continue;
      }

      if (outcome.kind === "no_supply") {
        upsertSnapshot(db, buildEmptyRow(v, "no_supply_from_pool"));
        stats.noData += 1;
        console.log(`${tag} ✗ pool found but no supply derivable`);
        continue;
      }

      // outcome is "no_pool" or "no_post_verification_data" — fall back to
      // pump.fun's native ath_market_cap. The mcap_at_start is the trigger
      // constant either way (verification fires on the bonding curve).
      const pumpInfo = await pump.getCoinInfo(v.token_address);
      if (pumpInfo == null) {
        upsertSnapshot(db, buildEmptyRow(v, "no_data"));
        stats.noData += 1;
        console.log(`${tag} ✗ no data (no GT pool, pump.fun missing)`);
        continue;
      }

      const row = buildPumpFunRow(v, {
        athMcapUsd: pumpInfo.athMcapUsd,
        athTimestampMs: pumpInfo.athTimestampMs,
      });
      upsertSnapshot(db, row);
      stats.fromPumpFunNative += 1;
      if (row.error_message?.includes("ath_predates_verification")) {
        stats.athPredatesVerification += 1;
      }
      const noteParts: string[] = [];
      if (outcome.kind === "no_post_verification_data") {
        noteParts.push("GT has no post-verification candles");
      }
      if (row.error_message) noteParts.push(row.error_message);
      const note = noteParts.length > 0 ? ` (${noteParts.join("; ")})` : "";
      console.log(
        `${tag} ◆ pump_fun mcap_start=$${formatUsd(row.mcap_at_start_usd)} ath=$${formatUsd(row.ath_mcap_usd)}${note}`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      upsertSnapshot(db, buildEmptyRow(v, `error: ${msg.slice(0, 200)}`));
      stats.noData += 1;
      erroredTokens.set(v.token_address, msg.slice(0, 80));
      console.log(`${tag} ! error ${msg.slice(0, 120)}`);
    }
  }

  db.close();

  console.log(`\n[backfill] done. summary:`);
  console.log(`  total processed:           ${stats.total}`);
  console.log(`  from gecko_terminal:       ${stats.fromGecko}`);
  console.log(`  from pump_fun_native:      ${stats.fromPumpFunNative}`);
  console.log(`    of which ATH predates verification: ${stats.athPredatesVerification}`);
  console.log(`  no data:                   ${stats.noData}`);
  console.log(`  skipped (sibling errored): ${stats.skippedDuplicateError}`);
  if (stats.skippedDuplicateError > 0 || stats.noData > 0) {
    console.log(`\n  re-run \`npm run analysis:backfill\` to retry rows persisted with 'error:' messages.`);
  }
};

const formatUsd = (n: number | null): string => {
  if (n == null || !Number.isFinite(n)) return "?";
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(2)}K`;
  return n.toFixed(2);
};

void (async () => {
  try {
    await main();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`\n[backfill] FATAL: ${msg}`);
    process.exit(1);
  }
})();
