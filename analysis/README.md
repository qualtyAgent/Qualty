# analysis/

Local-only retrospective analytics for verified tokens. Backfills historical
mcap (at verification + ATH after), writes 3 CSVs and a self-contained
`graph.html` with bucketed survival/histogram/threshold tables.

## Prereqs

1. `npm run setup:safe-psql` (one-time, from repo root) — populates `~/.pg_service.conf`.
2. `npm run tunnel:db` (each session) — opens the SSH tunnel to prod Postgres.

## Full workflow

```
npm run analysis:backfill                            # 1. primary GT mcap fetch
npm run analysis:refresh                             # 2. SOL price + pump.fun ATH upgrade + validation
BIRDEYE_API_KEY=xxx npm run analysis:recompute       # 3. minute-level time-above-threshold
npm run analysis:render                              # 4. CSVs + graph.html
open analysis/output/graph.html
```

Steps 2–3 are optional (improvements over a backfill-only run) but produce the
correct/finished dataset. Each step is idempotent — re-running picks up where
the previous left off.

`npm run analysis` runs **only** steps 1 + 4 (backfill + render) for the
quick first pass.

## What each step does

| step | reads | writes | external APIs |
|---|---|---|---|
| `backfill` | prod DB (verifications/tokens) | `mcap_snapshots` (gecko + pump.fun) | GeckoTerminal, pump.fun |
| `refresh` | `mcap_snapshots`, CoinGecko, pump.fun | sets `sol_price_usd_at_verification`, recomputes `mcap_at_start_usd` (per-row), upgrades `ath_mcap_usd` from pump.fun's native `ath_market_cap` if higher, runs internal-consistency validation | CoinGecko (1 call), pump.fun (~497 calls @ 1s) |
| `recompute` | `mcap_snapshots`, Birdeye | sets `minutes_above_34k`, `streak_minutes_above_34k`, `phases_above_34k` | Birdeye (paginated minute price) |
| `render` | prod DB (verdicts) + `mcap_snapshots` | 3 CSVs + `graph.html` | none |

## Refresh — what the validation pass enforces

1. **Pump-upgrades where `ath_mcap / (ath_price × supply) > 5`** are reverted to
   gecko. Fires when pump.fun's `ath_market_cap` was computed against a
   different supply than ours (PFUSC-class stale-supply rows).
2. **`ath_price`** is back-derived as `ath_mcap / supply` for surviving
   pump-upgrades, so `ath_price × supply = ath_mcap` is consistent everywhere.
3. **Rows with `ath_mcap < mcap_at_start`** are nulled out (`error_message =
   ath_below_trigger_floor`). These come from intra-day SOL drift on
   midnight-bucketed daily candles, or pump.fun returning bad data — the true
   peak is unrecoverable with free APIs.
4. **`ath_source`** defaults to `gecko_terminal` for any row left unlabeled.

## Recompute — Birdeye config

- **`BIRDEYE_API_KEY`** — required. Sign up at https://birdeye.so.
- **`BIRDEYE_INTERVAL`** — `1m`/`5m`/`15m`/.../`1D`. Default `15m`. Each
  datapoint counts as `interval` minutes when measuring time-above-threshold.
  Free tier (30k req/mo) fits a full backfill at `15m`. `1m` needs a paid tier.

The fast-path skip: rows where `ath_mcap < migration_threshold` (per-row,
`360 × SOL_USD`) are persisted as `0 minutes` without any Birdeye call.
Currently ~75% of rows skip the API.

## Buckets (mutually exclusive, used by render)

Per token, claims are aggregated using the same "sticky verified" rule the app
uses (`ClaimService.findBestVerdicts`):

- **all_verified** — every claim has been `verified` in some run
- **partial_verified** — at least one claim verified, but not all
- **larp** — at least one `larp` and zero `verified`
- **excluded** (not plotted) — only `untestable` / `inconclusive` verdicts

## Known data limitations

- **Daily-candle midnight timestamps**: gecko ATHs are timestamped at 00:00 UTC
  of the day the high was reached, not the actual within-day moment. Cosmetic.
- **Pump-source ATHs that Birdeye can't see**: ~38 rows show `ath_mcap > threshold`
  but `minutes_above_34k = 0`. Pump.fun captured a brief bonding-curve peak that
  Birdeye (Raydium-only) didn't index. Real data, just a coverage gap between
  the two providers.
- **16 rows nulled by validation pass**: their migration peak is unrecoverable
  with free APIs (would need on-chain transaction history via Helius/Birdeye
  paid tier).

## What gets written

```
analysis/
├── data/mcap.db              # SQLite cache. Re-runs near-instant.
└── output/
    ├── all_verified.csv
    ├── partial_verified.csv
    ├── larp.csv
    └── graph.html            # headline + survival + histogram + top-10 tables
```

`graph.html` is a single self-contained file. No build step, no server.

## Read-only against prod

Connects via `service=larpscan-prod` (host=localhost, port=5435 — your local
SSH tunnel). The `ai_readonly` role only has `SELECT`. No writes to prod.
