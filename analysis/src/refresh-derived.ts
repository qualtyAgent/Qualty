// Fixes derived data on existing rows:
//   1. Updates `sol_price_usd_at_verification` and `mcap_at_start_usd` from
//      a one-shot CoinGecko historical SOL price fetch (replaces the constant
//      $15K placeholder with the actual `162 × SOL_USD_at_verification`).
//   2. For every gecko_terminal row, fetches pump.fun's native ath_market_cap.
//      If pump.fun reports a higher ATH and its timestamp is post-verification,
//      replaces the row's ath_mcap_usd / ath_reached_at and sets
//      ath_source = 'pump_fun_native_post_verify'.
//
// Idempotent: safe to re-run. Uses the existing pump.fun client.

import { PumpFunClient } from "./pump-fun-fallback";
import { openSqlite } from "./db";
import { fetchSolPriceHistory, lookupSolPrice, SolPriceSeries } from "./sol-price";

// 360 SOL bonding-curve fill × 0.45 monitor verification ratio = 162 × SOL_USD
const VERIFICATION_TRIGGER_FACTOR = 162;

interface RowSnapshot {
  verification_id: number;
  token_address: string;
  symbol: string | null;
  verification_started_at: string;
  data_source: string;
  ath_mcap_usd: number | null;
  ath_reached_at: string | null;
  ath_source: string | null;
}

const fmtUsd = (n: number | null): string => {
  if (n == null || !Number.isFinite(n)) return "?";
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
};

const main = async (): Promise<void> => {
  const db = openSqlite();
  console.log(`[refresh] opened sqlite at ${db.name}`);

  // ---- Fix #3: SOL-aware mcap_at_start ----
  const range = db
    .prepare(
      `SELECT MIN(verification_started_at) AS min_t,
              MAX(verification_started_at) AS max_t,
              COUNT(*)                     AS total
       FROM mcap_snapshots`,
    )
    .get() as { min_t: string | null; max_t: string | null; total: number };
  if (!range.min_t || !range.max_t || range.total === 0) {
    db.close();
    console.log("[refresh] no rows in cache, nothing to do");
    return;
  }
  const fromUnix = Math.floor(new Date(range.min_t).getTime() / 1000) - 86_400;
  const toUnix = Math.ceil(new Date(range.max_t).getTime() / 1000) + 86_400;
  console.log(
    `[refresh] fetching SOL/USD history ${range.min_t} → ${range.max_t} from CoinGecko...`,
  );
  let solSeries: SolPriceSeries;
  try {
    solSeries = await fetchSolPriceHistory(fromUnix, toUnix);
  } catch (err) {
    db.close();
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`CoinGecko fetch failed: ${msg}`);
  }
  console.log(
    `[refresh] received ${solSeries.length} SOL price points (${new Date(solSeries[0]?.unixMs ?? 0).toISOString().slice(0, 10)} → ${new Date(solSeries[solSeries.length - 1]?.unixMs ?? 0).toISOString().slice(0, 10)})`,
  );

  const allRows = db
    .prepare(
      `SELECT verification_id, verification_started_at FROM mcap_snapshots`,
    )
    .all() as { verification_id: number; verification_started_at: string }[];
  const updateStart = db.prepare(
    `UPDATE mcap_snapshots
        SET sol_price_usd_at_verification = ?,
            mcap_at_start_usd             = ?
      WHERE verification_id = ?`,
  );
  const tx = db.transaction((rows: typeof allRows) => {
    for (const r of rows) {
      const ts = new Date(r.verification_started_at).getTime();
      const sol = lookupSolPrice(solSeries, ts);
      const mcapStart = VERIFICATION_TRIGGER_FACTOR * sol;
      updateStart.run(sol, mcapStart, r.verification_id);
    }
  });
  tx(allRows);
  const sample = allRows.slice(0, 3).map((r) => {
    const sol = lookupSolPrice(solSeries, new Date(r.verification_started_at).getTime());
    return `  ${r.verification_started_at.slice(0, 10)} → SOL=$${sol.toFixed(2)} → start=$${(VERIFICATION_TRIGGER_FACTOR * sol).toFixed(0)}`;
  }).join("\n");
  console.log(`[refresh] updated mcap_at_start for ${allRows.length} rows. sample:\n${sample}`);

  // ---- Fix #1: pump.fun ath fallback for gecko rows ----
  const geckoRows = db
    .prepare(
      `SELECT verification_id, token_address, symbol, verification_started_at,
              data_source, ath_mcap_usd, ath_reached_at, ath_source
       FROM mcap_snapshots
       WHERE data_source = 'gecko_terminal'
         AND ath_source IS NULL`,
    )
    .all() as RowSnapshot[];
  console.log(
    `\n[refresh] fetching pump.fun ATH for ${geckoRows.length} unchecked gecko rows...`,
  );

  const pump = new PumpFunClient();
  const updateAth = db.prepare(
    `UPDATE mcap_snapshots
        SET ath_mcap_usd   = ?,
            ath_reached_at = ?,
            ath_source     = ?
      WHERE verification_id = ?`,
  );

  let upgraded = 0;
  let kept = 0;
  let pumpMissing = 0;
  let predates = 0;
  let upgradeAccUsd = 0;

  for (let i = 0; i < geckoRows.length; i++) {
    const r = geckoRows[i];
    const tag = `[${i + 1}/${geckoRows.length}] ${r.token_address}${r.symbol ? ` (${r.symbol})` : ""}`;
    const info = await pump.getCoinInfo(r.token_address);
    if (!info || info.athMcapUsd == null || info.athTimestampMs == null) {
      pumpMissing += 1;
      console.log(`${tag} (no pump.fun data)`);
      continue;
    }
    const verifMs = new Date(r.verification_started_at).getTime();
    if (info.athTimestampMs < verifMs) {
      // pump.fun's all-time high predates verification — can't safely use it.
      // Mark the row as gecko_terminal so we know we considered pump.fun.
      updateAth.run(
        r.ath_mcap_usd,
        r.ath_reached_at,
        "gecko_terminal",
        r.verification_id,
      );
      predates += 1;
      console.log(`${tag} pump ath predates verification, keep gecko`);
      continue;
    }
    const currentAth = r.ath_mcap_usd ?? 0;
    if (info.athMcapUsd > currentAth) {
      const upgradeBy = info.athMcapUsd - currentAth;
      updateAth.run(
        info.athMcapUsd,
        new Date(info.athTimestampMs).toISOString(),
        "pump_fun_native_post_verify",
        r.verification_id,
      );
      upgraded += 1;
      upgradeAccUsd += upgradeBy;
      console.log(
        `${tag} ✓ upgraded ${fmtUsd(currentAth)} → ${fmtUsd(info.athMcapUsd)} (+${fmtUsd(upgradeBy)})`,
      );
    } else {
      // Pump.fun has a (post-verification) ATH but it's not higher than gecko.
      // Mark as gecko_terminal so we know it was checked.
      updateAth.run(
        r.ath_mcap_usd,
        r.ath_reached_at,
        "gecko_terminal",
        r.verification_id,
      );
      kept += 1;
    }
  }

  // ---- Validation pass: enforce internal consistency ----

  // V1: pump-upgrades where the implied supply differs from our supply by
  // > 5× indicate stale supply on pump.fun's side (PFUSC-class). Revert
  // those rows to `ath_price × supply` so all values use the same supply.
  const v1 = db
    .prepare(
      `UPDATE mcap_snapshots
          SET ath_mcap_usd = ath_price_usd * supply,
              ath_source   = 'gecko_terminal'
        WHERE data_source = 'gecko_terminal'
          AND ath_source = 'pump_fun_native_post_verify'
          AND ath_price_usd IS NOT NULL AND supply IS NOT NULL
          AND ath_mcap_usd / (ath_price_usd * supply) > 5`,
    )
    .run();

  // V2: for surviving pump-upgrades, back-derive `ath_price` from the
  // (trusted) pump-reported mcap so `ath_price × supply = ath_mcap` is
  // consistent across the entire table.
  const v2 = db
    .prepare(
      `UPDATE mcap_snapshots
          SET ath_price_usd = ath_mcap_usd / supply
        WHERE data_source = 'gecko_terminal'
          AND ath_source = 'pump_fun_native_post_verify'
          AND supply IS NOT NULL`,
    )
    .run();

  // V3: any row where ath_mcap < mcap_at_start is physically impossible —
  // a gecko-tracked token migrated, hitting ~$30K. The data is wrong
  // (intra-day SOL drift, pump.fun bad value, GT pre-verify candle, etc.).
  // NULL the ATH and duration columns; render filters via isPlottable.
  const v3 = db
    .prepare(
      `UPDATE mcap_snapshots
          SET ath_mcap_usd             = NULL,
              ath_price_usd            = NULL,
              ath_reached_at           = NULL,
              minutes_above_34k        = NULL,
              streak_minutes_above_34k = NULL,
              phases_above_34k         = NULL,
              error_message            = COALESCE(error_message || '; ath_below_trigger_floor',
                                                   'ath_below_trigger_floor')
        WHERE data_source = 'gecko_terminal'
          AND ath_mcap_usd IS NOT NULL
          AND ath_mcap_usd < mcap_at_start_usd`,
    )
    .run();

  // V4: any row with non-null ATH and null ath_source gets labeled — we
  // checked it and the gecko value won (no upgrade applied).
  const v4 = db
    .prepare(
      `UPDATE mcap_snapshots
          SET ath_source = 'gecko_terminal'
        WHERE data_source = 'gecko_terminal'
          AND ath_source IS NULL
          AND ath_mcap_usd IS NOT NULL`,
    )
    .run();

  db.close();

  console.log(`\n[refresh] done.`);
  console.log(`  rows updated mcap_at_start:  ${allRows.length}`);
  console.log(`  gecko rows checked:          ${geckoRows.length}`);
  console.log(`    upgraded by pump.fun ath:  ${upgraded} (cumulative +${fmtUsd(upgradeAccUsd)})`);
  console.log(`    kept gecko ath:            ${kept}`);
  console.log(`    pump.fun ath predates:     ${predates}`);
  console.log(`    pump.fun no data:          ${pumpMissing}`);
  console.log(`  validation pass:`);
  console.log(`    V1 reverted bad-supply pump-upgrades: ${v1.changes}`);
  console.log(`    V2 back-derived ath_price:            ${v2.changes}`);
  console.log(`    V3 nulled sub-trigger ATH rows:       ${v3.changes}`);
  console.log(`    V4 labeled missing ath_source:        ${v4.changes}`);
};

void (async () => {
  try {
    await main();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`\n[refresh] FATAL: ${msg}`);
    process.exit(1);
  }
})();
