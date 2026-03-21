import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { fetchMonitoredTokensPaginated, fetchMonitorStats } from "../features/monitor/api";
import { MonitorTable, MonitorToolbar, type StatusFilter } from "../features/monitor/components/MonitorTable";
import { useMonitorWebSocket } from "../features/monitor/hooks/useMonitorFeed";
import { useMonitorStore } from "../features/monitor/store";
import type { MonitorStats } from "../features/monitor/types";

type StatsView = "today" | "allTime";

export const MonitorPage: React.FC = () => {
  useMonitorWebSocket();

  const tokens = useMonitorStore((s) => s.tokens);
  const setTokens = useMonitorStore((s) => s.setTokens);
  const syncStats = useMonitorStore((s) => s.syncStats);
  const isConnected = useMonitorStore((s) => s.isConnected);
  const allTime = useMonitorStore((s) => s.allTimeStats);
  const today = useMonitorStore((s) => s.todayStats);

  const [view, setView] = useState<StatsView>("today");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  const stats = view === "today" ? today : allTime;

  // Load tokens from REST — refetch every 30s
  const { data: tokenData, isLoading } = useQuery({
    queryKey: ["monitor-tokens"],
    queryFn: () => fetchMonitoredTokensPaginated(0, 100),
    refetchInterval: 30_000,
  });

  // Load stats from REST — refetch every 30s as fallback for quiet periods when no WS events fire
  const { data: statsData } = useQuery({
    queryKey: ["monitor-stats"],
    queryFn: fetchMonitorStats,
    refetchInterval: 30_000,
  });

  useEffect(() => {
    if (tokenData?.items) setTokens(tokenData.items);
  }, [tokenData, setTokens]);

  useEffect(() => {
    if (statsData) syncStats(statsData);
  }, [statsData, syncStats]);

  return (
    <section className="bg-surface-0 relative min-h-screen overflow-x-clip text-white">
      <div
        className="bg-brand/8 pointer-events-none absolute top-0 left-1/2 h-[400px] w-[800px] -translate-x-1/2
          rounded-full blur-[120px]"
      />

      <div
        className="relative z-10 mx-auto w-full max-w-[1280px] px-5 pt-[calc(8rem+var(--banner-h,0px))] pb-16 font-mono
          transition-[padding-top] duration-200 md:px-6 lg:px-8"
      >
        <header className="mb-5 sm:mb-6">
          <div className="flex items-center gap-2 sm:gap-3">
            <h1
              className="site-display-font text-lg leading-[1.08] font-semibold tracking-[0.02em] text-white uppercase
                sm:text-[clamp(1.25rem,1.7vw,1.55rem)]"
            >
              Qualty Monitor
            </h1>

            <div className="flex items-center gap-1.5">
              <span
                className={`inline-block h-2 w-2 rounded-full
                  ${isConnected ? "bg-emerald-400 motion-safe:animate-pulse" : "bg-white/25"}`}
              />
              <span className="text-[11px] tracking-wide text-white/40 uppercase">
                {isConnected ? "Live" : "Reconnecting"}
              </span>
            </div>
          </div>
          <p className="mt-1.5 max-w-sm text-xs text-white/50 sm:mt-2">
            Potential utility tokens are monitored, auto-verified at threshold, and dropped when stale.
          </p>
        </header>

        {/* Stats view toggle */}
        <div className="mb-4 flex justify-end">
          <StatsToggle view={view} onChange={setView} />
        </div>

        {/* Dashboard stat cards */}
        <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <StatCard label="Tokens Launched" value={stats.totalLaunched.toLocaleString()} />
          <StatCard label="Utility Detected" value={stats.utilityDetected.toLocaleString()} />
          <StatCard label="Dropped" value={stats.droppedCount.toLocaleString()} />
          <StatCard label="Utility Rate" value={utilityRate(stats)} />
          <StatCard label="Verified" value={stats.verifiedCount.toLocaleString()} />
        </div>

        {/* Search + filter toolbar */}
        <div className="mb-4">
          <MonitorToolbar
            search={search}
            onSearchChange={setSearch}
            statusFilter={statusFilter}
            onStatusFilterChange={setStatusFilter}
          />
        </div>

        <MonitorTable
          tokens={tokens}
          isConnected={isConnected}
          search={search}
          statusFilter={statusFilter}
          isLoading={isLoading}
        />
      </div>
    </section>
  );
};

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

const toggleBtnClass = [
  "cursor-pointer rounded-md px-4 py-2.5 text-xs font-medium tracking-wide",
  "transition-colors duration-150 sm:px-3 sm:py-1",
].join(" ");

const StatsToggle: React.FC<{ view: StatsView; onChange: (v: StatsView) => void }> = ({ view, onChange }) => (
  <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/2 p-0.5">
    <button
      type="button"
      onClick={() => onChange("today")}
      className={`${toggleBtnClass} ${ view === "today" ? "bg-white/10 text-white" : "text-white/45 hover:text-white/70"
        }`}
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
