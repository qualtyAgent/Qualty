import { useCallback, useMemo, useState } from "react";

import { retryFailedToken } from "../features/monitor/api";
import {
  filterTokens,
  type SortDirection,
  type SortField,
  sortTokens,
} from "../features/monitor/components/monitor-table.utils";
import { MonitorStatsHeader } from "../features/monitor/components/MonitorStats";
import { MonitorTable } from "../features/monitor/components/MonitorTable";
import { MonitorToolbar } from "../features/monitor/components/MonitorToolbar";
import { MonitorViewTabs } from "../features/monitor/components/MonitorViewTabs";
import { EMPTY_FILTER, type MonitorFilterState } from "../features/monitor/filter";
import { useMonitorFeed } from "../features/monitor/hooks/useMonitorFeed";

export const MonitorLivePage: React.FC = () => {
  const {
    tokens,
    setTokens,
    isConnected,
    allTimeStats: allTime,
    todayStats: today,
    isLoading,
    isTruncated,
  } = useMonitorFeed();

  const [search, setSearch] = useState("");
  const [filterState, setFilterState] = useState<MonitorFilterState>(EMPTY_FILTER);
  const [sortField, setSortField] = useState<SortField | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");

  const handleRetry = useCallback(
    async (address: string) => {
      const prevStatus = tokens.find((t) => t.address === address)?.status;
      setTokens((prev) => prev.map((t) => (t.address === address ? { ...t, status: "in_queue" as const } : t)));
      try {
        await retryFailedToken(address);
      } catch {
        // Revert optimistic update on failure
        if (prevStatus) {
          setTokens((prev) => prev.map((t) => (t.address === address ? { ...t, status: prevStatus } : t)));
        }
      }
    },
    [tokens, setTokens],
  );

  const handleSort = useCallback(
    (field: SortField): void => {
      if (field !== sortField) {
        setSortField(field);
        setSortDirection(field === "detected" ? "desc" : "asc");
      } else if (sortDirection === (field === "detected" ? "desc" : "asc")) {
        setSortDirection(sortDirection === "asc" ? "desc" : "asc");
      } else {
        setSortField(null);
      }
    },
    [sortField, sortDirection],
  );

  const processed = useMemo(() => {
    const filtered = filterTokens(tokens, search, filterState);
    return sortField ? sortTokens(filtered, sortField, sortDirection) : filtered;
  }, [tokens, search, filterState, sortField, sortDirection]);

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

        <MonitorStatsHeader allTime={allTime} today={today} />

        <hr className="mb-6 border-white/15" />

        {/* View tabs + toolbar */}
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <MonitorViewTabs />
        </div>

        <div className="mb-4">
          <MonitorToolbar
            search={search}
            onSearchChange={setSearch}
            filterState={filterState}
            onFilterChange={setFilterState}
          />
        </div>

        {isTruncated && (
          <p className="mb-3 rounded-md border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-400/80">
            Some active tokens are not shown — the live feed is limited to 200 tokens.
          </p>
        )}

        <MonitorTable
          tokens={processed}
          unfilteredCount={tokens.length}
          onRetry={handleRetry}
          isLoading={isLoading}
          emptyMessage={
            isConnected
              ? "Waiting for tokens... Utility tokens with Twitter + custom website are rare."
              : "Connecting to monitor feed..."
          }
          noMatchesMessage="No tokens match your search or filter."
          loadingMessage="Loading live tokens..."
          sort={{ field: sortField, direction: sortDirection, onSort: handleSort }}
        />
      </div>
    </section>
  );
};
