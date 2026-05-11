import fs from "node:fs";

import { Bucket, classify, summarize } from "./classify";
import { PATHS } from "./config";
import { McapSnapshotRow, openSqlite } from "./db";
import { fetchVerdicts } from "./fetch-verdicts";

interface PlotPoint {
  tokenAddress: string;
  symbol: string | null;
  verificationId: number;
  verificationStartedAt: string;
  mcapAtStartUsd: number;
  athMcapUsd: number;
  athReachedAt: string | null;
  multiple: number;
  dataSource: string;
  /** Source provider for ath_mcap: gecko_terminal, pump_fun_native, etc. */
  athSource: string | null;
  /** SOL/USD at verification (from refresh-derived). Null until refresh runs. */
  solPriceUsd: number | null;
  /** Maximum mcap Birdeye observed during the post-verification window. */
  birdeyeMaxMcapUsd: number | null;
  /** From recompute-duration. Null if recompute hasn't run. Cumulative minutes above migration threshold. */
  minutesAbove34k: number | null;
  /** Longest contiguous minutes above migration threshold. */
  streakMinutesAbove34k: number | null;
  /** Number of distinct above-threshold phases. */
  phasesAbove34k: number | null;
}

type PlottedBucket = "all_verified" | "partial_verified" | "larp";

const PLOTTABLE_DATA_SOURCES = new Set(["gecko_terminal", "pump_fun_native"]);

const isPlottable = (row: McapSnapshotRow): boolean => {
  if (!PLOTTABLE_DATA_SOURCES.has(row.data_source)) return false;
  if (row.mcap_at_start_usd == null || row.ath_mcap_usd == null) return false;
  if (row.mcap_at_start_usd <= 0 || row.ath_mcap_usd <= 0) return false;
  if (
    row.data_source === "pump_fun_native" &&
    typeof row.error_message === "string" &&
    row.error_message.includes("ath_predates_verification")
  ) {
    return false;
  }
  return true;
};

/**
 * Loads all plottable snapshots and reduces to one row per token (the earliest
 * *plottable* verification). Earliest = longest "ATH after" window.
 */
const loadEarliestPerToken = (): Map<string, PlotPoint> => {
  const db = openSqlite();
  const rows = db
    .prepare(
      `SELECT * FROM mcap_snapshots ORDER BY token_address ASC, verification_started_at ASC`,
    )
    .all() as McapSnapshotRow[];
  db.close();

  const out = new Map<string, PlotPoint>();
  for (const row of rows) {
    if (!isPlottable(row)) continue;
    if (out.has(row.token_address)) continue;
    const mcapStart = row.mcap_at_start_usd!;
    const ath = row.ath_mcap_usd!;
    out.set(row.token_address, {
      tokenAddress: row.token_address,
      symbol: row.symbol,
      verificationId: row.verification_id,
      verificationStartedAt: row.verification_started_at,
      mcapAtStartUsd: mcapStart,
      athMcapUsd: ath,
      athReachedAt: row.ath_reached_at,
      multiple: ath / mcapStart,
      dataSource: row.data_source,
      athSource: row.ath_source,
      solPriceUsd: row.sol_price_usd_at_verification,
      birdeyeMaxMcapUsd: row.birdeye_max_mcap_usd,
      minutesAbove34k: row.minutes_above_34k,
      streakMinutesAbove34k: row.streak_minutes_above_34k,
      phasesAbove34k: row.phases_above_34k,
    });
  }
  return out;
};

const csvEscape = (v: string | number): string => {
  const s = String(v);
  if (s.includes(",") || s.includes('"') || /[\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
};

const writeCsv = (filePath: string, points: PlotPoint[]): void => {
  const header = [
    "token_address",
    "symbol",
    "verification_id",
    "verification_started_at",
    "mcap_at_start_usd",
    "ath_mcap_usd",
    "ath_source",
    "birdeye_max_mcap_usd",
    "ath_reached_at",
    "multiple",
    "minutes_above_34k",
    "streak_minutes_above_34k",
    "phases_above_34k",
    "data_source",
  ];
  const lines = [header.join(",")];
  for (const p of points) {
    lines.push(
      [
        p.tokenAddress,
        p.symbol ?? "",
        p.verificationId,
        p.verificationStartedAt,
        p.mcapAtStartUsd.toFixed(2),
        p.athMcapUsd.toFixed(2),
        p.athSource ?? "",
        p.birdeyeMaxMcapUsd != null ? p.birdeyeMaxMcapUsd.toFixed(2) : "",
        p.athReachedAt ?? "",
        p.multiple.toFixed(4),
        p.minutesAbove34k ?? "",
        p.streakMinutesAbove34k ?? "",
        p.phasesAbove34k ?? "",
        p.dataSource,
      ]
        .map(csvEscape)
        .join(","),
    );
  }
  fs.writeFileSync(filePath, lines.join("\n") + "\n", "utf8");
};

/**
 * Embeds JSON inside a `<script>` block. Replaces `<` with its `<`
 * escape so an attacker-controlled token symbol containing `</script>` cannot
 * break out. Also escapes U+2028/U+2029 — legitimate JS line terminators
 * not escaped by JSON.
 */
const escapeJsonForScript = (json: string): string =>
  json
    .replace(/</g, "\\u003c")
    .replace(new RegExp("\\u2028", "g"), "\\u2028")
    .replace(new RegExp("\\u2029", "g"), "\\u2029");

// ---------- statistics ----------

interface BucketStats {
  count: number;
  median: number;
  mean: number;
  p25: number;
  p75: number;
  p90: number;
  max: number;
  bestAthUsd: number;
  pctAtLeast2x: number;
  pctAtLeast5x: number;
  pctAtLeast10x: number;
  pctBelow1x: number;
  /** Subset of `count` that has a non-null minutes_above_34k value. */
  durationCount: number;
  /** Median cumulative minutes above $34K across rows that have data. */
  medianMinutesAbove: number;
  p90MinutesAbove: number;
  maxMinutesAbove: number;
  /** Median longest-streak minutes above $34K. */
  medianStreakMinutes: number;
  /** Median number of distinct above-$34K phases per token. */
  medianPhases: number;
  /** Maximum number of phases observed for a single token. */
  maxPhases: number;
  /**
   * % of bucket whose **longest contiguous streak** above $34K ≥ each
   * threshold (in minutes), parallel to STREAK_THRESHOLDS_MIN. NaN where
   * recompute hasn't run for any rows in the bucket.
   */
  streakPctAtLeast: number[];
}

const quantile = (sortedAsc: number[], q: number): number => {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.min(sortedAsc.length - 1, Math.max(0, Math.floor(q * sortedAsc.length)));
  return sortedAsc[idx];
};

const computeStats = (points: PlotPoint[]): BucketStats => {
  if (points.length === 0) {
    return {
      count: 0, median: 0, mean: 0, p25: 0, p75: 0, p90: 0, max: 0,
      bestAthUsd: 0,
      pctAtLeast2x: 0, pctAtLeast5x: 0, pctAtLeast10x: 0, pctBelow1x: 0,
      durationCount: 0, medianMinutesAbove: 0, p90MinutesAbove: 0, maxMinutesAbove: 0,
      medianStreakMinutes: 0, medianPhases: 0, maxPhases: 0,
      streakPctAtLeast: STREAK_THRESHOLDS_MIN.map(() => NaN),
    };
  }
  const m = points.map((p) => p.multiple).sort((a, b) => a - b);
  const sum = m.reduce((acc, v) => acc + v, 0);
  const fracAtLeast = (n: number) => points.filter((p) => p.multiple >= n).length / points.length;
  const fracBelow = (n: number) => points.filter((p) => p.multiple < n).length / points.length;
  const bestAthUsd = points.reduce((acc, p) => Math.max(acc, p.athMcapUsd), 0);
  const durations = points
    .map((p) => p.minutesAbove34k)
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);
  const streaks = points
    .map((p) => p.streakMinutesAbove34k)
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);
  const phaseCounts = points
    .map((p) => p.phasesAbove34k)
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);
  return {
    count: points.length,
    median: quantile(m, 0.5),
    mean: sum / m.length,
    p25: quantile(m, 0.25),
    p75: quantile(m, 0.75),
    p90: quantile(m, 0.9),
    max: m[m.length - 1],
    bestAthUsd,
    pctAtLeast2x: fracAtLeast(2) * 100,
    pctAtLeast5x: fracAtLeast(5) * 100,
    pctAtLeast10x: fracAtLeast(10) * 100,
    pctBelow1x: fracBelow(1) * 100,
    durationCount: durations.length,
    medianMinutesAbove: durations.length ? quantile(durations, 0.5) : 0,
    p90MinutesAbove:    durations.length ? quantile(durations, 0.9) : 0,
    maxMinutesAbove:    durations.length ? durations[durations.length - 1] : 0,
    medianStreakMinutes: streaks.length ? quantile(streaks, 0.5) : 0,
    medianPhases:        phaseCounts.length ? quantile(phaseCounts, 0.5) : 0,
    maxPhases:           phaseCounts.length ? phaseCounts[phaseCounts.length - 1] : 0,
    // `streaks` already contains 0-valued rows (recompute ran but token never
    // crossed) so the denominator captures the full bucket population that
    // has been recomputed; tokens still pending recompute are NaN'd out below.
    streakPctAtLeast: STREAK_THRESHOLDS_MIN.map((t) =>
      streaks.length === 0 ? NaN : (streaks.filter((s) => s >= t).length / streaks.length) * 100,
    ),
  };
};

// ---------- survival function (1 - CDF) ----------

interface SurvivalPoint {
  x: number; // multiple
  y: number; // fraction of bucket with multiple >= x (0..1)
}

const buildSurvivalCurve = (points: PlotPoint[]): SurvivalPoint[] => {
  if (points.length === 0) return [];
  const sortedDesc = [...points].map((p) => p.multiple).sort((a, b) => b - a);
  const n = sortedDesc.length;
  const out: SurvivalPoint[] = [];
  // Anchor at the highest multiple, then step down — each point: "fraction
  // of bucket whose multiple is >= this value". Plotted as a step curve.
  for (let i = 0; i < n; i++) {
    out.push({ x: sortedDesc[i], y: (i + 1) / n });
  }
  return out;
};

// Thresholds shown in the "% of bucket whose streak ≥ X" table.
const STREAK_THRESHOLDS_MIN = [1, 5, 15, 30, 60, 360, 1440] as const;
const STREAK_THRESHOLD_LABELS = ["≥1m", "≥5m", "≥15m", "≥30m", "≥1h", "≥6h", "≥1d"];

// ---------- streak-minutes survival ----------

const buildStreakSurvivalCurve = (points: PlotPoint[]): SurvivalPoint[] => {
  const streaks = points
    .map((p) => p.streakMinutesAbove34k)
    .filter((v): v is number => v !== null && v > 0);
  if (streaks.length === 0) return [];
  // Use the same denominator (all rows with recompute data) so a token whose
  // streak is 0 minutes still counts toward the bucket — they just don't get
  // a point on the curve. The y-value at the smallest x reflects "% with any
  // streak above zero", which is meaningful for the comparison.
  const denom = points.filter((p) => p.streakMinutesAbove34k !== null).length;
  if (denom === 0) return [];
  const sortedDesc = [...streaks].sort((a, b) => b - a);
  return sortedDesc.map((s, i) => ({ x: s, y: (i + 1) / denom }));
};

// ---------- phases histogram bins ----------

const PHASE_BINS: { label: string; lo: number; hi: number }[] = [
  { label: "0",   lo: 0, hi: 1 },
  { label: "1",   lo: 1, hi: 2 },
  { label: "2",   lo: 2, hi: 3 },
  { label: "3",   lo: 3, hi: 4 },
  { label: "4–5", lo: 4, hi: 6 },
  { label: "6+",  lo: 6, hi: Infinity },
];

const buildPhasesHistogram = (points: PlotPoint[]): number[] => {
  const phases = points
    .map((p) => p.phasesAbove34k)
    .filter((v): v is number => v !== null);
  const counts = PHASE_BINS.map(() => 0);
  for (const p of phases) {
    const idx = PHASE_BINS.findIndex((b) => p >= b.lo && p < b.hi);
    if (idx >= 0) counts[idx] += 1;
  }
  if (phases.length === 0) return counts;
  return counts.map((c) => (c / phases.length) * 100);
};

// ---------- fine-grained multiple histogram (count-based) ----------

const MULTIPLE_FINE_BINS: { label: string; lo: number; hi: number }[] = [
  { label: "<1x",     lo: 0,    hi: 1 },
  { label: "1–1.5x",  lo: 1,    hi: 1.5 },
  { label: "1.5–2x",  lo: 1.5,  hi: 2 },
  { label: "2–3x",    lo: 2,    hi: 3 },
  { label: "3–5x",    lo: 3,    hi: 5 },
  { label: "5–7x",    lo: 5,    hi: 7 },
  { label: "7–10x",   lo: 7,    hi: 10 },
  { label: "10–15x",  lo: 10,   hi: 15 },
  { label: "15–25x",  lo: 15,   hi: 25 },
  { label: "25–50x",  lo: 25,   hi: 50 },
  { label: "50–100x", lo: 50,   hi: 100 },
  { label: "≥100x",   lo: 100,  hi: Infinity },
];

/** % of bucket per fine bin — comparable across uneven group sizes. */
const buildMultipleFinePct = (points: PlotPoint[]): number[] => {
  const counts = MULTIPLE_FINE_BINS.map(() => 0);
  for (const p of points) {
    const idx = MULTIPLE_FINE_BINS.findIndex((b) => p.multiple >= b.lo && p.multiple < b.hi);
    if (idx >= 0) counts[idx] += 1;
  }
  if (points.length === 0) return counts;
  return counts.map((c) => (c / points.length) * 100);
};

/** Five-number summary + outliers per bucket, for box-plot rendering. */
interface BoxStats {
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  /** Outliers beyond 1.5×IQR from Q1/Q3. */
  outliers: number[];
}

const buildBoxStats = (points: PlotPoint[]): BoxStats => {
  if (points.length === 0) {
    return { min: 0, q1: 0, median: 0, q3: 0, max: 0, outliers: [] };
  }
  const sorted = points.map((p) => p.multiple).sort((a, b) => a - b);
  const q = (frac: number): number => {
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(frac * sorted.length)));
    return sorted[idx];
  };
  const q1 = q(0.25);
  const q3 = q(0.75);
  const iqr = q3 - q1;
  const whiskerLo = q1 - 1.5 * iqr;
  const whiskerHi = q3 + 1.5 * iqr;
  const inWhisker = sorted.filter((v) => v >= whiskerLo && v <= whiskerHi);
  const outliers = sorted.filter((v) => v < whiskerLo || v > whiskerHi);
  return {
    min: inWhisker.length > 0 ? inWhisker[0] : sorted[0],
    q1,
    median: q(0.5),
    q3,
    max: inWhisker.length > 0 ? inWhisker[inWhisker.length - 1] : sorted[sorted.length - 1],
    outliers,
  };
};

// ---------- multiple histogram bins ----------

const HISTOGRAM_BINS: { label: string; lo: number; hi: number }[] = [
  { label: "< 1x",     lo: 0,    hi: 1 },
  { label: "1–2x",     lo: 1,    hi: 2 },
  { label: "2–5x",     lo: 2,    hi: 5 },
  { label: "5–10x",    lo: 5,    hi: 10 },
  { label: "10–25x",   lo: 10,   hi: 25 },
  { label: "25–100x",  lo: 25,   hi: 100 },
  { label: "≥ 100x",   lo: 100,  hi: Infinity },
];

const buildHistogram = (points: PlotPoint[]): number[] => {
  const counts = HISTOGRAM_BINS.map(() => 0);
  for (const p of points) {
    const idx = HISTOGRAM_BINS.findIndex((b) => p.multiple >= b.lo && p.multiple < b.hi);
    if (idx >= 0) counts[idx] += 1;
  }
  if (points.length === 0) return counts;
  return counts.map((c) => (c / points.length) * 100); // % of bucket
};

// ---------- HTML rendering ----------

interface RenderPayload {
  buckets: Record<PlottedBucket, PlotPoint[]>;
  stats: Record<PlottedBucket, BucketStats>;
  survival: Record<PlottedBucket, SurvivalPoint[]>;
  histogram: Record<PlottedBucket, number[]>;
  multipleFinePct: Record<PlottedBucket, number[]>;
  multipleBox: Record<PlottedBucket, BoxStats>;
  streakSurvival: Record<PlottedBucket, SurvivalPoint[]>;
  phasesHistogram: Record<PlottedBucket, number[]>;
  meta: {
    totalTokens: number;
    excluded: number;
    notPlottable: number;
  };
}

const renderHtml = (p: RenderPayload): string => {
  const payload = escapeJsonForScript(JSON.stringify({
    buckets: p.buckets,
    stats: p.stats,
    survival: p.survival,
    histogram: p.histogram,
    histogramLabels: HISTOGRAM_BINS.map((b) => b.label),
    streakSurvival: p.streakSurvival,
    phasesHistogram: p.phasesHistogram,
    phasesLabels: PHASE_BINS.map((b) => b.label),
    streakThresholdLabels: STREAK_THRESHOLD_LABELS,
    multipleFinePct: p.multipleFinePct,
    multipleFineLabels: MULTIPLE_FINE_BINS.map((b) => b.label),
    multipleBox: p.multipleBox,
  }));
  const metaJson = escapeJsonForScript(JSON.stringify(p.meta));

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>LarpScan — verified-token outcomes</title>
<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js"></script>
<style>
  :root { color-scheme: dark; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
         background: #0e0e12; color: #e6e6ee; margin: 0; padding: 24px;
         max-width: 1400px; margin-inline: auto; }
  h1 { font-size: 22px; font-weight: 600; margin: 0 0 4px; }
  .meta { color: #9aa0b3; font-size: 13px; margin-bottom: 28px; }
  h2 { font-size: 14px; font-weight: 600; margin: 32px 0 12px;
       text-transform: uppercase; letter-spacing: 0.06em; color: #b8bbcd; }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; font-size: 13px; }
  th, td { padding: 10px 12px; text-align: right; border-bottom: 1px solid #25252e; }
  th:first-child, td:first-child { text-align: left; }
  th { color: #9aa0b3; font-weight: 600; font-size: 11px;
       text-transform: uppercase; letter-spacing: 0.05em; }
  td.bucket-cell { font-weight: 600; }
  .bucket-all     { color: #22c55e; }
  .bucket-partial { color: #eab308; }
  .bucket-larp    { color: #ef4444; }
  .card { background: #16161d; border: 1px solid #25252e; border-radius: 12px; padding: 20px; }
  .chart-card { height: 460px; }
  .grid { display: grid; gap: 24px; }
  .grid-3 { grid-template-columns: 1fr; }
  @media (min-width: 1100px) { .grid-3 { grid-template-columns: 1fr 1fr 1fr; } }
  .grid-2 { grid-template-columns: 1fr; }
  @media (min-width: 1100px) { .grid-2 { grid-template-columns: 1fr 1fr; } }
  .canvas-wrap { position: relative; height: 100%; }
  .top-list { font-size: 12px; }
  .top-list th, .top-list td { padding: 6px 8px; }
  .top-list a { color: #b8bbcd; text-decoration: none; font-family: ui-monospace, "SF Mono", monospace; }
  .top-list a:hover { color: #fff; text-decoration: underline; }
  .full-list { font-size: 12px; width: 100%; }
  .full-list th, .full-list td { padding: 6px 10px; white-space: nowrap; }
  .full-list a { color: #b8bbcd; text-decoration: none; font-family: ui-monospace, "SF Mono", monospace; }
  .full-list a:hover { color: #fff; text-decoration: underline; }
  .full-list .ca {
    color: #6e7080; font-family: ui-monospace, "SF Mono", monospace; font-size: 11px;
    cursor: pointer; user-select: none;
  }
  .full-list .ca:hover { color: #b8bbcd; }
  .full-list .ca.copied { color: #22c55e; }
  .full-scroll { max-height: 600px; overflow: auto; }
  .full-scroll thead { position: sticky; top: 0; background: #16161d; z-index: 1; }
  .full-stack { display: grid; gap: 24px; grid-template-columns: 1fr; }
  footer { margin-top: 36px; color: #6e7080; font-size: 12px; }
</style>
</head>
<body>
  <h1>Verified tokens — post-verification mcap multiple</h1>
  <p class="meta">
    Each token: <strong>mcap_at_start = 162 × SOL_USD</strong> at the verification's exact timestamp
    (the monitor's bonding-curve trigger formula <code>360 SOL × 0.45 × SOL_USD</code>).
    Migration threshold is <strong>360 × SOL_USD</strong> per token (≈$30–45K depending on SOL).
    <strong>ATH</strong> = highest mcap reached after verification — daily candle high from
    GeckoTerminal, or pump.fun's native <code>ath_market_cap</code> when GT missed the migration peak.
    <strong>multiple</strong> = ATH ÷ start.
  </p>

  <h2>Headline</h2>
  <div class="card">
    <table>
      <thead>
        <tr>
          <th>bucket</th><th>n</th><th>median</th><th>mean</th><th>p90</th><th>max</th>
          <th>best ATH</th><th>≥ 2x</th><th>≥ 5x</th><th>≥ 10x</th>
          <th>med total &gt; $34K</th><th>med streak &gt; $34K</th><th>med phases</th>
        </tr>
      </thead>
      <tbody id="headline-tbody"></tbody>
    </table>
    <div id="duration-coverage" style="margin-top:8px;font-size:11px;color:#6e7080"></div>
  </div>

  <h2>% of bucket whose longest streak above $34K reached at least…</h2>
  <div class="card">
    <table id="streak-threshold-table">
      <thead><tr id="streak-table-thead"></tr></thead>
      <tbody id="streak-table-tbody"></tbody>
    </table>
    <div id="streak-table-note" style="margin-top:8px;font-size:11px;color:#6e7080"></div>
  </div>

  <h2>Detailed stats</h2>
  <div class="card">
    <table>
      <thead>
        <tr>
          <th>bucket</th><th>n</th><th>median</th><th>p25</th><th>p75</th><th>p90</th><th>max</th>
          <th>≥ 2x</th><th>≥ 5x</th><th>≥ 10x</th><th>&lt; 1x</th>
        </tr>
      </thead>
      <tbody id="stats-tbody"></tbody>
    </table>
  </div>

  <h2>X distribution — % of bucket per multiple bin</h2>
  <p class="meta" style="margin-bottom:12px">
    Each bar shows the <strong>fraction of tokens in that bucket</strong>
    whose ATH multiple fell in the range. Normalized per group so 47-token
    "3/3 verified" is comparable to 152-token "larp" — the shape is what
    matters, not raw counts. Independent of Birdeye (uses pump.fun ATH + GT).
  </p>
  <div class="card chart-card" style="height:420px"><div class="canvas-wrap"><canvas id="chart-multiple-fine"></canvas></div></div>

  <h2>Box plot — distribution shape per bucket (log scale)</h2>
  <p class="meta" style="margin-bottom:12px">
    Five-number summary per bucket: min / Q1 / median / Q3 / max (whiskers at
    1.5×IQR, dots are outliers). Compact way to see whether verified tokens
    skew higher than larps, with the heavy right tail visible on log scale.
  </p>
  <div class="card chart-card" style="height:380px"><div class="canvas-wrap"><canvas id="chart-box"></canvas></div></div>

  <h2>Survival function — % of bucket reaching ≥ Nx</h2>
  <div class="card chart-card"><div class="canvas-wrap"><canvas id="chart-survival"></canvas></div></div>

  <h2>Distribution — % of bucket per multiple bin</h2>
  <div class="card chart-card"><div class="canvas-wrap"><canvas id="chart-histogram"></canvas></div></div>

  <h2>Time above $34K — sustainability + flakiness</h2>
  <div class="grid grid-2">
    <div class="card chart-card">
      <div style="font-size:13px;font-weight:600;color:#b8bbcd;margin-bottom:8px">
        Streak survival — % of bucket whose longest contiguous run ≥ X
      </div>
      <div class="canvas-wrap"><canvas id="chart-streak"></canvas></div>
    </div>
    <div class="card chart-card">
      <div style="font-size:13px;font-weight:600;color:#b8bbcd;margin-bottom:8px">
        Phase distribution — # of distinct above-$34K runs per token
      </div>
      <div class="canvas-wrap"><canvas id="chart-phases"></canvas></div>
    </div>
  </div>
  <div id="duration-chart-note" style="font-size:11px;color:#6e7080;margin-top:6px"></div>

  <h2>Top 10 by multiple, per bucket</h2>
  <div class="grid grid-3" id="top-lists"></div>

  <h2>Full per-token detail — all plottable rows</h2>
  <p class="meta" style="margin-bottom:16px">
    One row per token, sorted by multiple. Symbol opens DexScreener; click the
    grey CA short to copy the full address. Tables scroll vertically with sticky headers.
    <strong>start</strong> = mcap_at_verification (per-row, SOL-priced).
    <strong>thresh</strong> = migration threshold (360 × SOL_USD).
    <strong>total / streak</strong> = cumulative / longest contiguous time above threshold from
    Birdeye 15m candles. <strong>—</strong> means recompute hasn't run for that row.
  </p>
  <div class="full-stack" id="full-lists"></div>

  <footer id="footer"></footer>

  <script>
    const DATA = ${payload};
    const META = ${metaJson};

    const COLORS = {
      all_verified:     "#22c55e",
      partial_verified: "#eab308",
      larp:             "#ef4444",
    };
    const LABELS = {
      all_verified:     "3/3 verified",
      partial_verified: "≥1 verified",
      larp:             "larp",
    };
    const CLASSES = {
      all_verified:     "bucket-all",
      partial_verified: "bucket-partial",
      larp:             "bucket-larp",
    };
    const ORDER = ["all_verified", "partial_verified", "larp"];

    const fmtMult = (n) => Number.isFinite(n) ? n.toFixed(2) + "x" : "?";
    const fmtPct  = (n) => Number.isFinite(n) ? n.toFixed(1) + "%" : "?";
    const fmtUsd = (n) => {
      if (!Number.isFinite(n)) return "?";
      if (n >= 1e9) return "$" + (n/1e9).toFixed(2) + "B";
      if (n >= 1e6) return "$" + (n/1e6).toFixed(2) + "M";
      if (n >= 1e3) return "$" + (n/1e3).toFixed(1) + "K";
      return "$" + n.toFixed(0);
    };
    const fmtDur = (mins) => {
      if (mins == null || !Number.isFinite(mins)) return "—";
      if (mins === 0) return "0m";
      if (mins < 60) return mins + "m";
      if (mins < 1440) return Math.floor(mins/60) + "h " + (mins%60) + "m";
      const d = Math.floor(mins/1440), h = Math.floor((mins%1440)/60);
      return d + "d " + h + "h";
    };

    // ---- headline table ----
    const headlineBody = document.getElementById("headline-tbody");
    let totalDur = 0, totalRows = 0;
    for (const b of ORDER) {
      const s = DATA.stats[b];
      totalDur += s.durationCount;
      totalRows += s.count;
      const hasDur = s.durationCount > 0;
      const tr = document.createElement("tr");
      tr.innerHTML = \`
        <td class="bucket-cell \${CLASSES[b]}">\${LABELS[b]}</td>
        <td>\${s.count}</td>
        <td>\${fmtMult(s.median)}</td>
        <td>\${fmtMult(s.mean)}</td>
        <td>\${fmtMult(s.p90)}</td>
        <td>\${fmtMult(s.max)}</td>
        <td>\${fmtUsd(s.bestAthUsd)}</td>
        <td>\${fmtPct(s.pctAtLeast2x)}</td>
        <td>\${fmtPct(s.pctAtLeast5x)}</td>
        <td>\${fmtPct(s.pctAtLeast10x)}</td>
        <td>\${hasDur ? fmtDur(s.medianMinutesAbove)  : "—"}</td>
        <td>\${hasDur ? fmtDur(s.medianStreakMinutes) : "—"}</td>
        <td>\${hasDur ? s.medianPhases.toFixed(0)     : "—"}</td>\`;
      headlineBody.appendChild(tr);
    }
    document.getElementById("duration-coverage").textContent =
      totalDur === 0
        ? "time-above-$34K columns require Birdeye data — run \`npm run analysis:recompute\` after setting BIRDEYE_API_KEY."
        : "time-above-$34K based on " + totalDur + "/" + totalRows + " plottable tokens (rest haven't been recomputed yet).";

    // ---- streak threshold table ----
    const streakThead = document.getElementById("streak-table-thead");
    const headHtml = ['<th>bucket</th>', '<th>n</th>']
      .concat(DATA.streakThresholdLabels.map(l => '<th>' + l + '</th>'))
      .join("");
    streakThead.innerHTML = headHtml;
    const streakBody = document.getElementById("streak-table-tbody");
    let anyDur = 0;
    for (const b of ORDER) {
      const s = DATA.stats[b];
      const cells = s.streakPctAtLeast
        .map(v => "<td>" + (Number.isFinite(v) ? fmtPct(v) : "—") + "</td>")
        .join("");
      if (Number.isFinite(s.streakPctAtLeast[0])) anyDur += 1;
      const tr = document.createElement("tr");
      tr.innerHTML =
        '<td class="bucket-cell ' + CLASSES[b] + '">' + LABELS[b] + '</td>' +
        '<td>' + s.count + '</td>' + cells;
      streakBody.appendChild(tr);
    }
    document.getElementById("streak-table-note").textContent =
      anyDur === 0
        ? "Populates after \`npm run analysis:recompute\`."
        : "Streak granularity = BIRDEYE_INTERVAL (default 15m). Sub-interval thresholds (e.g. ≥1m on a 15m run) read the same as the interval until you switch to BIRDEYE_INTERVAL=1m on a paid tier.";

    // ---- detailed stats table ----
    const tbody = document.getElementById("stats-tbody");
    for (const b of ORDER) {
      const s = DATA.stats[b];
      const tr = document.createElement("tr");
      tr.innerHTML = \`
        <td class="bucket-cell \${CLASSES[b]}">\${LABELS[b]}</td>
        <td>\${s.count}</td>
        <td>\${fmtMult(s.median)}</td>
        <td>\${fmtMult(s.p25)}</td>
        <td>\${fmtMult(s.p75)}</td>
        <td>\${fmtMult(s.p90)}</td>
        <td>\${fmtMult(s.max)}</td>
        <td>\${fmtPct(s.pctAtLeast2x)}</td>
        <td>\${fmtPct(s.pctAtLeast5x)}</td>
        <td>\${fmtPct(s.pctAtLeast10x)}</td>
        <td>\${fmtPct(s.pctBelow1x)}</td>\`;
      tbody.appendChild(tr);
    }

    // ---- fine-grained multiple % distribution ----
    new Chart(document.getElementById("chart-multiple-fine").getContext("2d"), {
      type: "bar",
      data: {
        labels: DATA.multipleFineLabels,
        datasets: ORDER.map((b) => ({
          label: LABELS[b] + " (n=" + DATA.stats[b].count + ")",
          data: DATA.multipleFinePct[b],
          backgroundColor: COLORS[b] + "cc",
          borderColor: COLORS[b],
          borderWidth: 1,
        })),
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        scales: {
          x: {
            title: { display: true, text: "ATH multiple (since $15K trigger)", color: "#b8bbcd" },
            ticks: { color: "#9aa0b3" },
            grid: { display: false },
          },
          y: {
            title: { display: true, text: "% of bucket", color: "#b8bbcd" },
            ticks: { color: "#9aa0b3", callback: (v) => v.toFixed(0) + "%" },
            grid: { color: "#25252e" },
            beginAtZero: true,
          },
        },
        plugins: {
          legend: { labels: { color: "#e6e6ee" } },
          tooltip: {
            callbacks: {
              title: (items) => "multiple " + items[0].label,
              label: (ctx) => ctx.dataset.label.split(" (")[0] + ": " + ctx.parsed.y.toFixed(1) + "% of bucket",
            },
          },
        },
      },
    });

    // ---- box plot (manual, since Chart.js v4 has no native box type) ----
    // Each bucket gets one row. We render four overlaid datasets:
    //   1. Whiskers: a horizontal floating bar from min to max (thin).
    //   2. IQR box: a horizontal floating bar from Q1 to Q3 (thicker, colored).
    //   3. Median tick: a tiny floating bar centered on the median.
    //   4. Outliers: scatter points for values beyond 1.5×IQR.
    // X-axis is log so the heavy right tail is readable.
    const boxRows = ORDER.map((b, i) => ({ bucket: b, y: ORDER.length - i }));
    const boxYLabels = boxRows.map((r) => LABELS[r.bucket] + " (n=" + DATA.stats[r.bucket].count + ")");
    const boxDatasets = [];
    for (const { bucket, y } of boxRows) {
      const s = DATA.multipleBox[bucket];
      const color = COLORS[bucket];
      // Whiskers (thin floating bar, full color faint).
      boxDatasets.push({
        label: bucket + "_whisker",
        type: "bar",
        data: [{ x: [s.min, s.max], y }],
        backgroundColor: color + "33",
        borderColor: color + "66",
        borderWidth: 1,
        borderSkipped: false,
        barThickness: 4,
        order: 3,
      });
      // IQR box (thicker, full color).
      boxDatasets.push({
        label: bucket + "_iqr",
        type: "bar",
        data: [{ x: [s.q1, s.q3], y }],
        backgroundColor: color + "cc",
        borderColor: color,
        borderWidth: 1,
        borderSkipped: false,
        barThickness: 28,
        order: 2,
      });
      // Median tick (very narrow floating bar centered on median).
      const eps = s.median * 0.02;
      boxDatasets.push({
        label: bucket + "_median",
        type: "bar",
        data: [{ x: [Math.max(s.min, s.median - eps), s.median + eps], y }],
        backgroundColor: "#0e0e12",
        borderColor: "#0e0e12",
        borderWidth: 0,
        barThickness: 28,
        order: 1,
      });
      // Outliers (scatter dots).
      if (s.outliers.length > 0) {
        boxDatasets.push({
          label: bucket + "_outliers",
          type: "scatter",
          data: s.outliers.map((v) => ({ x: v, y })),
          backgroundColor: color,
          borderColor: color,
          pointRadius: 3,
          pointHoverRadius: 5,
          order: 0,
        });
      }
    }
    new Chart(document.getElementById("chart-box").getContext("2d"), {
      type: "bar",
      data: { datasets: boxDatasets },
      options: {
        indexAxis: "y",
        responsive: true, maintainAspectRatio: false,
        scales: {
          x: {
            type: "logarithmic",
            title: { display: true, text: "ATH multiple (log scale)", color: "#b8bbcd" },
            ticks: { color: "#9aa0b3", callback: (v) => fmtMult(Number(v)) },
            grid: { color: "#25252e" },
            min: 0.3,
          },
          y: {
            type: "category",
            labels: boxYLabels.slice().reverse(),
            ticks: { color: "#e6e6ee", font: { weight: "600" } },
            grid: { display: false },
          },
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: (items) => {
                const i = items[0];
                const ds = i.dataset.label || "";
                const part = ds.split("_")[1];
                return part === "outliers" ? "outlier" : part;
              },
              label: (ctx) => {
                const raw = ctx.raw;
                if (Array.isArray(raw?.x)) return fmtMult(raw.x[0]) + " → " + fmtMult(raw.x[1]);
                return fmtMult(ctx.parsed.x);
              },
            },
          },
        },
      },
    });

    // ---- survival function ----
    new Chart(document.getElementById("chart-survival").getContext("2d"), {
      type: "line",
      data: {
        datasets: ORDER.map((b) => ({
          label: LABELS[b] + " (n=" + DATA.stats[b].count + ")",
          data: DATA.survival[b],
          borderColor: COLORS[b],
          backgroundColor: COLORS[b] + "33",
          borderWidth: 2,
          pointRadius: 0,
          pointHoverRadius: 4,
          stepped: "after",
          fill: false,
        })),
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        scales: {
          x: {
            type: "logarithmic",
            title: { display: true, text: "multiple (ATH ÷ start)", color: "#b8bbcd" },
            ticks: { color: "#9aa0b3", callback: (v) => fmtMult(v) },
            grid: { color: "#25252e" },
            min: 0.3,
          },
          y: {
            title: { display: true, text: "% of bucket reaching ≥ this multiple", color: "#b8bbcd" },
            ticks: { color: "#9aa0b3", callback: (v) => (v*100).toFixed(0) + "%" },
            grid: { color: "#25252e" },
            min: 0, max: 1,
          },
        },
        plugins: {
          legend: { labels: { color: "#e6e6ee" } },
          tooltip: {
            callbacks: {
              title: (items) => "multiple " + fmtMult(items[0].parsed.x),
              label: (ctx) => ctx.dataset.label.split(" (")[0] + ": " + (ctx.parsed.y * 100).toFixed(1) + "% of bucket",
            },
          },
        },
      },
    });

    // ---- histogram (grouped bars) ----
    new Chart(document.getElementById("chart-histogram").getContext("2d"), {
      type: "bar",
      data: {
        labels: DATA.histogramLabels,
        datasets: ORDER.map((b) => ({
          label: LABELS[b] + " (n=" + DATA.stats[b].count + ")",
          data: DATA.histogram[b],
          backgroundColor: COLORS[b] + "cc",
          borderColor: COLORS[b],
          borderWidth: 1,
        })),
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        scales: {
          x: { ticks: { color: "#9aa0b3" }, grid: { display: false } },
          y: {
            title: { display: true, text: "% of bucket", color: "#b8bbcd" },
            ticks: { color: "#9aa0b3", callback: (v) => v.toFixed(0) + "%" },
            grid: { color: "#25252e" },
            beginAtZero: true,
          },
        },
        plugins: {
          legend: { labels: { color: "#e6e6ee" } },
          tooltip: {
            callbacks: {
              label: (ctx) => ctx.dataset.label.split(" (")[0] + ": " + ctx.parsed.y.toFixed(1) + "% of bucket",
            },
          },
        },
      },
    });

    // ---- streak survival ----
    const totalStreakPoints = ORDER.reduce((acc, b) => acc + (DATA.streakSurvival[b]?.length || 0), 0);
    new Chart(document.getElementById("chart-streak").getContext("2d"), {
      type: "line",
      data: {
        datasets: ORDER.map((b) => ({
          label: LABELS[b] + " (n=" + DATA.stats[b].count + ")",
          data: DATA.streakSurvival[b],
          borderColor: COLORS[b],
          backgroundColor: COLORS[b] + "33",
          borderWidth: 2,
          pointRadius: 0,
          pointHoverRadius: 4,
          stepped: "after",
          fill: false,
        })),
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        scales: {
          x: {
            type: "logarithmic",
            title: { display: true, text: "longest streak (minutes, log scale)", color: "#b8bbcd" },
            ticks: { color: "#9aa0b3", callback: (v) => fmtDur(Number(v)) },
            grid: { color: "#25252e" },
            min: 1,
          },
          y: {
            title: { display: true, text: "% of bucket whose streak ≥ X", color: "#b8bbcd" },
            ticks: { color: "#9aa0b3", callback: (v) => (v*100).toFixed(0) + "%" },
            grid: { color: "#25252e" },
            min: 0, max: 1,
          },
        },
        plugins: {
          legend: { labels: { color: "#e6e6ee" } },
          tooltip: {
            callbacks: {
              title: (items) => "streak ≥ " + fmtDur(items[0].parsed.x),
              label: (ctx) => ctx.dataset.label.split(" (")[0] + ": " + (ctx.parsed.y * 100).toFixed(1) + "% of bucket",
            },
          },
        },
      },
    });

    // ---- phases histogram ----
    new Chart(document.getElementById("chart-phases").getContext("2d"), {
      type: "bar",
      data: {
        labels: DATA.phasesLabels,
        datasets: ORDER.map((b) => ({
          label: LABELS[b] + " (n=" + DATA.stats[b].count + ")",
          data: DATA.phasesHistogram[b],
          backgroundColor: COLORS[b] + "cc",
          borderColor: COLORS[b],
          borderWidth: 1,
        })),
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        scales: {
          x: {
            title: { display: true, text: "# distinct above-$34K phases", color: "#b8bbcd" },
            ticks: { color: "#9aa0b3" }, grid: { display: false },
          },
          y: {
            title: { display: true, text: "% of bucket", color: "#b8bbcd" },
            ticks: { color: "#9aa0b3", callback: (v) => v.toFixed(0) + "%" },
            grid: { color: "#25252e" },
            beginAtZero: true,
          },
        },
        plugins: {
          legend: { labels: { color: "#e6e6ee" } },
          tooltip: {
            callbacks: {
              label: (ctx) => ctx.dataset.label.split(" (")[0] + ": " + ctx.parsed.y.toFixed(1) + "% of bucket",
            },
          },
        },
      },
    });

    document.getElementById("duration-chart-note").textContent =
      totalStreakPoints === 0
        ? "Streak/phases charts populate after \`npm run analysis:recompute\` runs (Birdeye)."
        : "Read: streak chart steeper-right means tokens sustain longer. Phases bar at '1' = clean single-pump-and-dump; bars at '3+' = chop. 0 = never crossed $34K.";

    // ---- top-10 per bucket ----
    const topLists = document.getElementById("top-lists");
    for (const b of ORDER) {
      const top = [...DATA.buckets[b]]
        .sort((a, c) => c.multiple - a.multiple)
        .slice(0, 10);
      const card = document.createElement("div");
      card.className = "card";
      card.innerHTML = \`
        <div style="margin-bottom:12px;font-size:13px;font-weight:600;color:\${COLORS[b]}">\${LABELS[b]} — top 10</div>
        <table class="top-list">
          <thead><tr>
            <th>token</th><th>ATH</th><th>×</th>
            <th>total &gt;$34K</th><th>longest</th><th>phases</th>
          </tr></thead>
          <tbody>\${
            top.map(t => \`<tr>
              <td><a href="https://dexscreener.com/solana/\${t.tokenAddress}" target="_blank" rel="noopener">\${(t.symbol || t.tokenAddress.slice(0,6))}</a></td>
              <td>\${fmtUsd(t.athMcapUsd)}</td>
              <td>\${fmtMult(t.multiple)}</td>
              <td>\${fmtDur(t.minutesAbove34k)}</td>
              <td>\${fmtDur(t.streakMinutesAbove34k)}</td>
              <td>\${t.phasesAbove34k == null ? "—" : t.phasesAbove34k}</td>
            </tr>\`).join("")
          }</tbody>
        </table>\`;
      topLists.appendChild(card);
    }

    // ---- full per-token detail per bucket ----
    const fullLists = document.getElementById("full-lists");
    for (const b of ORDER) {
      const sorted = [...DATA.buckets[b]].sort((a, c) => c.multiple - a.multiple);
      const card = document.createElement("div");
      card.className = "card";
      card.innerHTML = \`
        <div style="margin-bottom:12px;font-size:13px;font-weight:600;color:\${COLORS[b]}">\${LABELS[b]} (n=\${sorted.length})</div>
        <div class="full-scroll">
          <table class="full-list">
            <thead><tr>
              <th>symbol</th><th>address</th><th>verified</th>
              <th>start</th><th>ATH</th><th>raydium ATH</th><th>multiple</th>
              <th>thresh</th><th>total &gt;</th><th>streak</th>
              <th>phases</th><th>src</th>
            </tr></thead>
            <tbody>\${
              sorted.map(t => {
                const threshold = (t.solPriceUsd != null && t.solPriceUsd > 0)
                  ? 360 * t.solPriceUsd : null;
                const srcShort = t.athSource === "pump_fun_native_post_verify" ? "pump"
                                : t.athSource === "gecko_terminal" ? "gt" : "—";
                const shortCa = t.tokenAddress.slice(0, 4) + "…" + t.tokenAddress.slice(-4);
                // Visual hint when pump.fun's ATH is materially higher than what
                // Birdeye actually saw on Raydium — venue mismatch.
                const venueGap = (t.birdeyeMaxMcapUsd != null && t.athMcapUsd > 0
                  && t.birdeyeMaxMcapUsd > 0 && t.athMcapUsd / t.birdeyeMaxMcapUsd > 1.5);
                const rayCellStyle = venueGap ? ' style="color:#eab308"' : '';
                return \`<tr>
                  <td><a href="https://dexscreener.com/solana/\${t.tokenAddress}" target="_blank" rel="noopener">\${(t.symbol || t.tokenAddress.slice(0,6))}</a></td>
                  <td><span class="ca" data-ca="\${t.tokenAddress}" title="click to copy \${t.tokenAddress}">\${shortCa}</span></td>
                  <td>\${t.verificationStartedAt.slice(0, 10)}</td>
                  <td>\${fmtUsd(t.mcapAtStartUsd)}</td>
                  <td>\${fmtUsd(t.athMcapUsd)}</td>
                  <td\${rayCellStyle}>\${t.birdeyeMaxMcapUsd == null ? "—" : fmtUsd(t.birdeyeMaxMcapUsd)}</td>
                  <td>\${fmtMult(t.multiple)}</td>
                  <td>\${threshold != null ? fmtUsd(threshold) : "—"}</td>
                  <td>\${fmtDur(t.minutesAbove34k)}</td>
                  <td>\${fmtDur(t.streakMinutesAbove34k)}</td>
                  <td>\${t.phasesAbove34k == null ? "—" : t.phasesAbove34k}</td>
                  <td>\${srcShort}</td>
                </tr>\`;
              }).join("")
            }</tbody>
          </table>
        </div>\`;
      fullLists.appendChild(card);
    }

    // Click-to-copy on CA spans (event delegation on the parent).
    document.getElementById("full-lists").addEventListener("click", (ev) => {
      const target = ev.target.closest(".ca");
      if (!target) return;
      const ca = target.getAttribute("data-ca");
      if (!ca) return;
      navigator.clipboard.writeText(ca).then(() => {
        const original = target.textContent;
        target.textContent = "✓ copied";
        target.classList.add("copied");
        setTimeout(() => {
          target.textContent = original;
          target.classList.remove("copied");
        }, 1100);
      }).catch(() => {});
    });

    document.getElementById("footer").textContent =
      "plotted: " + (DATA.buckets.all_verified.length + DATA.buckets.partial_verified.length + DATA.buckets.larp.length) +
      " • excluded (only untestable/inconclusive): " + META.excluded +
      " • not plottable (no OHLCV / pump-only with predating ATH): " + META.notPlottable +
      " • total monitor-triggered tokens: " + META.totalTokens;
  </script>
</body>
</html>
`;
};

const main = async (): Promise<void> => {
  const earliestPerToken = loadEarliestPerToken();
  console.log(`[render] plottable tokens: ${earliestPerToken.size}`);

  console.log(`[render] fetching verdicts from prod for bucketing...`);
  const verdicts = await fetchVerdicts();
  const buckets = classify(verdicts);
  const summary = summarize(buckets);
  console.log(
    `[render] buckets: all_verified=${summary.all_verified} partial_verified=${summary.partial_verified} larp=${summary.larp} excluded=${summary.excluded}`,
  );

  const grouped: Record<PlottedBucket, PlotPoint[]> = {
    all_verified: [],
    partial_verified: [],
    larp: [],
  };

  let notPlottable = 0;
  for (const [tokenAddress, bucket] of buckets) {
    if (bucket === "excluded") continue;
    const point = earliestPerToken.get(tokenAddress);
    if (!point) {
      notPlottable += 1;
      continue;
    }
    grouped[bucket].push(point);
  }

  for (const list of Object.values(grouped)) {
    list.sort((a, b) => b.athMcapUsd - a.athMcapUsd);
  }

  writeCsv(PATHS.csv.all_verified, grouped.all_verified);
  writeCsv(PATHS.csv.partial_verified, grouped.partial_verified);
  writeCsv(PATHS.csv.larp, grouped.larp);
  console.log(`[render] CSVs written:`);
  console.log(`  ${PATHS.csv.all_verified}     (${grouped.all_verified.length})`);
  console.log(`  ${PATHS.csv.partial_verified} (${grouped.partial_verified.length})`);
  console.log(`  ${PATHS.csv.larp}             (${grouped.larp.length})`);

  const stats: Record<PlottedBucket, BucketStats> = {
    all_verified: computeStats(grouped.all_verified),
    partial_verified: computeStats(grouped.partial_verified),
    larp: computeStats(grouped.larp),
  };
  const survival: Record<PlottedBucket, SurvivalPoint[]> = {
    all_verified: buildSurvivalCurve(grouped.all_verified),
    partial_verified: buildSurvivalCurve(grouped.partial_verified),
    larp: buildSurvivalCurve(grouped.larp),
  };
  const histogram: Record<PlottedBucket, number[]> = {
    all_verified: buildHistogram(grouped.all_verified),
    partial_verified: buildHistogram(grouped.partial_verified),
    larp: buildHistogram(grouped.larp),
  };
  const streakSurvival: Record<PlottedBucket, SurvivalPoint[]> = {
    all_verified: buildStreakSurvivalCurve(grouped.all_verified),
    partial_verified: buildStreakSurvivalCurve(grouped.partial_verified),
    larp: buildStreakSurvivalCurve(grouped.larp),
  };
  const phasesHistogram: Record<PlottedBucket, number[]> = {
    all_verified: buildPhasesHistogram(grouped.all_verified),
    partial_verified: buildPhasesHistogram(grouped.partial_verified),
    larp: buildPhasesHistogram(grouped.larp),
  };
  const multipleFinePct: Record<PlottedBucket, number[]> = {
    all_verified: buildMultipleFinePct(grouped.all_verified),
    partial_verified: buildMultipleFinePct(grouped.partial_verified),
    larp: buildMultipleFinePct(grouped.larp),
  };
  const multipleBox: Record<PlottedBucket, BoxStats> = {
    all_verified: buildBoxStats(grouped.all_verified),
    partial_verified: buildBoxStats(grouped.partial_verified),
    larp: buildBoxStats(grouped.larp),
  };

  fs.writeFileSync(
    PATHS.graphHtml,
    renderHtml({
      buckets: grouped,
      stats,
      survival,
      histogram,
      streakSurvival,
      phasesHistogram,
      multipleFinePct,
      multipleBox,
      meta: {
        totalTokens: buckets.size,
        excluded: summary.excluded,
        notPlottable,
      },
    }),
    "utf8",
  );
  console.log(`[render] graph written: ${PATHS.graphHtml}`);
  console.log(`\nopen analysis/output/graph.html`);
};

void (async () => {
  try {
    await main();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`\n[render] FATAL: ${msg}`);
    process.exit(1);
  }
})();
