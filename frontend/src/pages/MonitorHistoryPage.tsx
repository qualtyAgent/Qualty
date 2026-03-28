import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";

import { fetchMonitorStats, retryFailedToken } from "../features/monitor/api";
import { HistoryToolbar } from "../features/monitor/components/HistoryToolbar";
import type { SortDirection, SortField } from "../features/monitor/components/monitor-table.utils";
import { MonitorStatsHeader } from "../features/monitor/components/MonitorStats";
import { MonitorTable, PAGE_SIZE } from "../features/monitor/components/MonitorTable";
import { MonitorViewTabs } from "../features/monitor/components/MonitorViewTabs";
import { type HistoryFilter, resolveHistoryStatuses } from "../features/monitor/history-utils";
import { useMonitorHistory } from "../features/monitor/hooks/useMonitorHistory";
import { useDebounce } from "../hooks/use-debounce";
import { Route } from "../routes/monitor/history";

/** Only the "Detected" column supports server-side sort in history. */
const HISTORY_SORTABLE_FIELDS: SortField[] = ["detected"];

export const MonitorHistoryPage: React.FC = () => {
  const searchParams = Route.useSearch();
  const navigate = useNavigate({ from: "/monitor/history" });
  const queryClient = useQueryClient();

  // ── Local state with URL search param defaults ─────────────────────

  const page = searchParams.page ?? 0;
  const activeFilter: HistoryFilter = searchParams.filter ?? "all";
  const includeNoClaims = searchParams.includeNoClaims ?? false;
  const sortOrder = (searchParams.sortOrder as SortDirection) ?? "desc";

  // Local search input — responds instantly to keystrokes
  const [searchInput, setSearchInput] = useState(searchParams.search ?? "");
  const debouncedSearch = useDebounce(searchInput, 300);

  // Sync URL → local input on external navigation (back/forward, bookmark)
  const urlSearch = searchParams.search ?? "";
  useEffect(() => {
    setSearchInput(urlSearch);
  }, [urlSearch]);

  // Map filter chip to backend status string
  const statuses = resolveHistoryStatuses(activeFilter, includeNoClaims);
  const statusParam = statuses.join(",");

  // ── Data fetching ──────────────────────────────────────────────────

  // Default to updatedAt DESC (most recently completed first) when no explicit sort
  const effectiveSortBy = searchParams.sortBy ?? "updatedAt";

  const { data: historyData, isLoading } = useMonitorHistory({
    page,
    limit: PAGE_SIZE,
    status: statusParam,
    search: debouncedSearch || undefined,
    sortBy: effectiveSortBy,
    sortOrder: sortOrder,
  });

  const { data: statsData } = useQuery({
    queryKey: ["monitor-stats"],
    queryFn: fetchMonitorStats,
    refetchInterval: 30_000,
  });

  // ── Navigation helpers ─────────────────────────────────────────────

  const updateSearch = useCallback(
    (updates: Record<string, unknown>) => {
      void navigate({
        search: (prev) => ({ ...prev, ...updates }),
        replace: true,
      });
    },
    [navigate],
  );

  // Sync debounced search to URL for bookmarkability
  useEffect(() => {
    const urlSearch = searchParams.search ?? "";
    if (debouncedSearch !== urlSearch) {
      updateSearch({ search: debouncedSearch || undefined, page: 0 });
    }
  }, [debouncedSearch, searchParams.search, updateSearch]);

  const handlePageChange = useCallback((newPage: number) => updateSearch({ page: newPage }), [updateSearch]);

  const handleFilterChange = useCallback(
    (filter: HistoryFilter) =>
      updateSearch({ filter: filter === "all" ? undefined : filter, page: 0, includeNoClaims: undefined }),
    [updateSearch],
  );

  const handleIncludeNoClaimsChange = useCallback(
    (value: boolean) => updateSearch({ includeNoClaims: value || undefined, page: 0 }),
    [updateSearch],
  );

  const handleSort = useCallback(
    (field: SortField): void => {
      const urlField = field === "detected" ? "detectedAt" : undefined;
      if (!urlField) return;

      if (searchParams.sortBy !== urlField) {
        updateSearch({ sortBy: urlField, sortOrder: "desc", page: 0 });
      } else if (sortOrder === "desc") {
        updateSearch({ sortOrder: "asc", page: 0 });
      } else {
        updateSearch({ sortBy: undefined, sortOrder: undefined, page: 0 });
      }
    },
    [searchParams.sortBy, sortOrder, updateSearch],
  );

  const handleRetry = useCallback(
    async (address: string) => {
      try {
        await retryFailedToken(address);
        // Invalidate both live and history caches so the retry shows up everywhere
        void queryClient.invalidateQueries({ queryKey: ["monitor-tokens"] });
        void queryClient.invalidateQueries({ queryKey: ["monitor-history"] });
      } catch {
        // Retry failed — caches stay as-is, user can try again
      }
    },
    [queryClient],
  );

  // ── Derived values ─────────────────────────────────────────────────

  const tokens = historyData?.items ?? [];
  const totalPages = historyData ? Math.max(1, Math.ceil(historyData.total / PAGE_SIZE)) : 1;

  // Map URL sortBy back to SortField for the table header
  const tableSortField: SortField | null = searchParams.sortBy === "detectedAt" ? "detected" : null;

  // When a search or non-default filter is active, empty results means "no matches" not "no data"
  const unfilteredCount = debouncedSearch || activeFilter !== "all" ? 1 : undefined;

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
          <h1
            className="site-display-font text-lg leading-[1.08] font-semibold tracking-[0.02em] text-white uppercase
              sm:text-[clamp(1.25rem,1.7vw,1.55rem)]"
          >
            Qualty Monitor
          </h1>
          <p className="mt-1.5 max-w-sm text-xs text-white/50 sm:mt-2">
            Potential utility tokens are monitored, auto-verified at threshold, and dropped when stale.
          </p>
        </header>

        <MonitorStatsHeader allTime={statsData?.allTime} today={statsData?.today} />

        <hr className="mb-6 border-white/15" />

        {/* View tabs */}
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <MonitorViewTabs />
        </div>

        {/* Search + filter toolbar */}
        <div className="mb-4">
          <HistoryToolbar
            search={searchInput}
            onSearchChange={setSearchInput}
            activeFilter={activeFilter}
            onActiveFilterChange={handleFilterChange}
            includeNoClaims={includeNoClaims}
            onIncludeNoClaimsChange={handleIncludeNoClaimsChange}
          />
        </div>

        <MonitorTable
          tokens={tokens}
          unfilteredCount={unfilteredCount}
          onRetry={handleRetry}
          isLoading={isLoading}
          emptyMessage="No history tokens yet."
          noMatchesMessage="No tokens match your filter."
          loadingMessage="Loading history..."
          sort={{
            field: tableSortField,
            direction: sortOrder,
            onSort: handleSort,
            sortableFields: HISTORY_SORTABLE_FIELDS,
          }}
          pagination={{
            totalPages,
            currentPage: page,
            onPageChange: handlePageChange,
            totalCount: historyData?.total,
          }}
        />
      </div>
    </section>
  );
};
