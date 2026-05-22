import Database from "better-sqlite3";

import { PATHS, ensureDirs } from "./config";

export type DataSource = "gecko_terminal" | "pump_fun_native" | "none";
export type SupplySource =
  | "derived_from_fdv"
  | "pump_default_1b"
  | "helius_rpc"
  | "verification_threshold_constant";

export interface McapSnapshotRow {
  verification_id: number;
  token_address: string;
  symbol: string | null;
  verification_started_at: string;
  data_source: DataSource;
  pool_address: string | null;
  supply: number | null;
  supply_source: SupplySource | null;
  price_at_start_usd: number | null;
  mcap_at_start_usd: number | null;
  ath_price_usd: number | null;
  ath_mcap_usd: number | null;
  ath_reached_at: string | null;
  /**
   * **Cumulative** post-verification minutes the token's price (× supply)
   * was above the $34K migration threshold. Granularity = BIRDEYE_INTERVAL
   * (default 15m per datapoint). Populated by `recompute-duration`.
   */
  minutes_above_34k: number | null;
  /**
   * **Longest contiguous** run of consecutive datapoints above the $34K
   * threshold, expressed in minutes. Same data + interval as
   * `minutes_above_34k`. Populated by `recompute-duration`.
   */
  streak_minutes_above_34k: number | null;
  /**
   * Number of distinct post-verification "phases" above the $34K threshold —
   * each phase = one contiguous run of above-threshold datapoints, separated
   * by ≥1 below-threshold datapoint. A token that crossed up-down-up-down
   * 4 times has phases_above_34k = 2.
   */
  phases_above_34k: number | null;
  /**
   * SOL/USD price at the verification timestamp (CoinGecko hourly), used to
   * compute per-row `mcap_at_start_usd = 162 × SOL_USD` (the actual trigger
   * threshold formula `360 SOL × 0.45 × SOL_USD`). Populated by `refresh-derived`.
   */
  sol_price_usd_at_verification: number | null;
  /**
   * Which provider supplied `ath_mcap_usd`. `gecko_terminal` = derived from
   * GT daily candle highs. `pump_fun_native_post_verify` = upgraded to
   * pump.fun's native ath_market_cap because it was higher AND its timestamp
   * was post-verification. Set by `refresh-derived`.
   */
  ath_source: string | null;
  /**
   * Maximum mcap (price × supply) Birdeye observed across the post-verification
   * window. Lets us cross-check pump-source ATHs that Birdeye can't see
   * (bonding-curve peaks invisible to Raydium-tracking Birdeye). Populated
   * by `recompute-duration` for rows it actually fetched; null for fast-path
   * skipped rows (their ATH was already below threshold).
   */
  birdeye_max_mcap_usd: number | null;
  error_message: string | null;
  backfilled_at: string;
}

const DDL = `
CREATE TABLE IF NOT EXISTS mcap_snapshots (
  verification_id          INTEGER PRIMARY KEY,
  token_address            TEXT    NOT NULL,
  symbol                   TEXT,
  verification_started_at  TEXT    NOT NULL,
  data_source              TEXT    NOT NULL,
  pool_address             TEXT,
  supply                   REAL,
  supply_source            TEXT,
  price_at_start_usd       REAL,
  mcap_at_start_usd        REAL,
  ath_price_usd            REAL,
  ath_mcap_usd             REAL,
  ath_reached_at           TEXT,
  minutes_above_34k        INTEGER,
  streak_minutes_above_34k INTEGER,
  phases_above_34k         INTEGER,
  sol_price_usd_at_verification REAL,
  ath_source               TEXT,
  birdeye_max_mcap_usd     REAL,
  error_message            TEXT,
  backfilled_at            TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_mcap_token  ON mcap_snapshots(token_address);
CREATE INDEX IF NOT EXISTS idx_mcap_source ON mcap_snapshots(data_source);
`;

/** Idempotently add a column to an existing table. SQLite has no `ADD COLUMN
 *  IF NOT EXISTS`, so we check `pragma table_info` first. */
const ensureColumn = (
  db: Database.Database,
  table: string,
  column: string,
  decl: string,
): void => {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${decl}`);
  }
};

/**
 * Opens (and initializes if needed) the local SQLite cache. Safe to call from
 * both backfill and render entrypoints — DDL uses IF NOT EXISTS.
 */
export const openSqlite = (): Database.Database => {
  ensureDirs();
  const db = new Database(PATHS.sqliteFile);
  db.pragma("journal_mode = WAL");
  db.exec(DDL);
  // Migrate caches created before these columns were added.
  ensureColumn(db, "mcap_snapshots", "minutes_above_34k", "INTEGER");
  ensureColumn(db, "mcap_snapshots", "streak_minutes_above_34k", "INTEGER");
  ensureColumn(db, "mcap_snapshots", "phases_above_34k", "INTEGER");
  ensureColumn(db, "mcap_snapshots", "sol_price_usd_at_verification", "REAL");
  ensureColumn(db, "mcap_snapshots", "ath_source", "TEXT");
  ensureColumn(db, "mcap_snapshots", "birdeye_max_mcap_usd", "REAL");
  return db;
};

const SNAPSHOT_COLS = [
  "verification_id",
  "token_address",
  "symbol",
  "verification_started_at",
  "data_source",
  "pool_address",
  "supply",
  "supply_source",
  "price_at_start_usd",
  "mcap_at_start_usd",
  "ath_price_usd",
  "ath_mcap_usd",
  "ath_reached_at",
  "error_message",
] as const;

export const upsertSnapshot = (
  db: Database.Database,
  row: Omit<McapSnapshotRow, "backfilled_at">,
): void => {
  const placeholders = SNAPSHOT_COLS.map((c) => `@${c}`).join(", ");
  const updates = SNAPSHOT_COLS.filter((c) => c !== "verification_id")
    .map((c) => `${c} = excluded.${c}`)
    .concat(["backfilled_at = datetime('now')"])
    .join(", ");
  const sql = `
    INSERT INTO mcap_snapshots (${SNAPSHOT_COLS.join(", ")})
    VALUES (${placeholders})
    ON CONFLICT(verification_id) DO UPDATE SET ${updates};
  `;
  db.prepare(sql).run(row);
};

/**
 * Verification IDs already cached, EXCLUDING rows that failed with a transient
 * error (`error_message LIKE 'error:%'`). Those get re-attempted on the next
 * run so a one-off network blip doesn't permanently lose a token. Permanent
 * misses (`'no_data'`, `'pump_no_ath'`, etc.) are kept as-is.
 */
export const listExistingVerificationIds = (db: Database.Database): Set<number> => {
  const rows = db
    .prepare(
      `SELECT verification_id FROM mcap_snapshots
       WHERE NOT (data_source = 'none' AND error_message LIKE 'error:%')`,
    )
    .all() as { verification_id: number }[];
  return new Set(rows.map((r) => r.verification_id));
};
