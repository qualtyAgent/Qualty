import { useState } from "react";

import type { MonitorStats } from "../types";

// ── Helpers ───────────────────────────────────────────────────────────

const utilityRate = (stats: MonitorStats): string =>
  stats.totalLaunched > 0 ? ((stats.utilityDetected / stats.totalLaunched) * 100).toFixed(1) + "%" : "\u2014";

// ── Stat card ────────────────────────────────────────────────────────

const STAT_COLORS = {
  default: "text-white",
  success: "text-emerald-400",
  muted: "text-white/40",
} as const;

interface StatCardProps {
  label: string;
  value: string;
  variant?: keyof typeof STAT_COLORS;
}

const StatCard: React.FC<StatCardProps> = ({ label, value, variant = "default" }) => (
  <div className="bg-surface-1 flex flex-col rounded-lg border border-white/12 px-4 py-3">
    <span className="text-[11px] tracking-[0.14em] text-white/55 uppercase">{label}</span>
    <span className={`mt-1 text-xl font-semibold tabular-nums ${STAT_COLORS[variant]}`}>{value}</span>
  </div>
);

// ── Toggle ───────────────────────────────────────────────────────────

type StatsView = "today" | "allTime";

const toggleBtnClass = [
  "cursor-pointer rounded-md px-4 py-2.5 text-xs font-medium tracking-wide",
  "transition-colors duration-150 sm:px-3 sm:py-1",
].join(" ");

const StatsToggle: React.FC<{ view: StatsView; onChange: (v: StatsView) => void }> = ({ view, onChange }) => (
  <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/2 p-0.5">
    <button
      type="button"
      onClick={() => onChange("today")}
      className={`${toggleBtnClass}
        ${view === "today" ? "bg-white/10 text-white" : "text-white/45 hover:text-white/70"}`}
    >
      Today
    </button>
    <button
      type="button"
      onClick={() => onChange("allTime")}
      className={`${toggleBtnClass} ${
        view === "allTime" ? "bg-white/10 text-white" : "text-white/45 hover:text-white/70" }`}
    >
      All Time
    </button>
  </div>
);

// ── Composed section ─────────────────────────────────────────────────

interface MonitorStatsHeaderProps {
  allTime?: MonitorStats;
  today?: MonitorStats;
}

/** Stats toggle + stat cards — shared by live feed and history pages. */
export const MonitorStatsHeader: React.FC<MonitorStatsHeaderProps> = ({ allTime, today }) => {
  const [view, setView] = useState<StatsView>("today");
  const stats = view === "today" ? today : allTime;

  return (
    <>
      <div className="mb-4 flex justify-end">
        <StatsToggle view={view} onChange={setView} />
      </div>

      {stats && (
        <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <StatCard label="Tokens Launched" value={stats.totalLaunched.toLocaleString()} />
          <StatCard label="Utility Detected" value={stats.utilityDetected.toLocaleString()} />
          <StatCard label="Dropped" value={stats.droppedCount.toLocaleString()} />
          <StatCard label="Utility Rate" value={utilityRate(stats)} />
          <StatCard label="Verified" value={stats.verifiedCount.toLocaleString()} />
        </div>
      )}
    </>
  );
};
