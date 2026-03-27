import { useNavigate } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, RefreshCw, Search } from "lucide-react";
import { type KeyboardEvent, memo, useCallback, useEffect, useMemo, useState } from "react";

import { CopyableAddress } from "../../../components/CopyableAddress";
import { StatusBadge } from "../../../components/StatusBadge";
import { TokenImage } from "../../../components/TokenImage";
import { Input } from "../../../components/ui/input";
import { cleanUrl, formatUsd } from "../../../utils/string";
import { EMPTY_FILTER, type FilterChipStatus, type MonitorFilterState } from "../filter";
import type { MonitoredTokenStatus, MonitorFeedToken } from "../types";

// ── Types ───────────────────────────────────────────────────────────

type SortField = "detected" | "mcap";
type SortDirection = "asc" | "desc";

const PAGE_SIZE = 20;

// ── Status badge ────────────────────────────────────────────────────

const STATUS_CONFIG: Record<MonitoredTokenStatus, { label: string; variant: string }> = {
  monitoring: { label: "Monitoring", variant: "purple" },
  in_queue: { label: "In Queue", variant: "warning" },
  verifying: { label: "Verifying", variant: "purple-active" },
  verification_complete: { label: "Complete", variant: "success" },
  no_claims: { label: "No Claims", variant: "muted" },
  failed: { label: "Failed", variant: "danger" },
  trigger_failed: { label: "Failed", variant: "danger" },
};

const TokenStatusBadge: React.FC<{ status: MonitoredTokenStatus; compact?: boolean }> = ({ status, compact }) => {
  const config = STATUS_CONFIG[status] ?? STATUS_CONFIG.monitoring;
  const padding = compact
    ? "min-w-20 justify-center px-2 py-0.5 text-xs"
    : "inline-flex min-w-24 justify-center px-2.5 py-0.5 text-xs";

  return (
    <StatusBadge
      variant={config.variant as "purple" | "warning" | "purple-active" | "success" | "muted" | "danger"}
      className={padding}
    >
      {config.label}
    </StatusBadge>
  );
};

// ── Helpers ─────────────────────────────────────────────────────────

const formatTime = (iso: string, now: number): string => {
  const diffMs = now - new Date(iso).getTime();
  const diffSec = Math.max(0, Math.round(diffMs / 1000));

  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
};

const useNow = (): number => {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    // Respect prefers-reduced-motion — slower tick reduces visual churn
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const interval = prefersReducedMotion ? 10_000 : 1_000;
    const id = setInterval(() => setNow(Date.now()), interval);
    return () => clearInterval(id);
  }, []);

  return now;
};

const externalLinkClass = "text-xs text-white/60 transition-colors hover:text-brand hover:underline underline-offset-2";

// ── Filtering + sorting ─────────────────────────────────────────────

const filterTokens = (
  tokens: MonitorFeedToken[],
  search: string,
  filterState: MonitorFilterState,
): MonitorFeedToken[] => {
  let filtered = tokens;

  if (search) {
    const q = search.toLowerCase();
    filtered = filtered.filter(
      (t) =>
        t.symbol.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        t.address.toLowerCase().includes(q) ||
        t.websiteUrl?.toLowerCase().includes(q) ||
        t.twitterHandle?.toLowerCase().includes(q),
    );
  }

  if (filterState.active.size > 0) {
    filtered = filtered.filter((t) => {
      if (filterState.active.has(t.status as FilterChipStatus)) return true;
      if (t.status === "trigger_failed" && filterState.active.has("failed")) return true;
      if (t.status === "no_claims" && filterState.active.has("verification_complete") && filterState.includeNoClaims) {
        return true;
      }

      return false;
    });
  }

  return filtered;
};

const sortTokens = (tokens: MonitorFeedToken[], field: SortField, direction: SortDirection): MonitorFeedToken[] => {
  const sorted = [...tokens];
  const dir = direction === "asc" ? 1 : -1;

  sorted.sort((a, b) => {
    if (field === "detected") {
      return (new Date(a.detectedAt).getTime() - new Date(b.detectedAt).getTime()) * dir;
    }
    if (field === "mcap") {
      return ((a.marketCapUsd ?? 0) - (b.marketCapUsd ?? 0)) * dir;
    }
    return 0;
  });

  return sorted;
};

// ── X Account cell ──────────────────────────────────────────────────

const XAccountCell: React.FC<{ twitterUrl: string | null; twitterHandle: string | null }> = ({
  twitterUrl,
  twitterHandle,
}) => {
  if (twitterHandle && twitterUrl) {
    return (
      <a
        href={twitterUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        className={externalLinkClass}
      >
        @{twitterHandle}
      </a>
    );
  }

  if (twitterUrl) {
    return (
      <a
        href={twitterUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        className={externalLinkClass}
      >
        Community
      </a>
    );
  }

  return <span className="text-xs text-white/25">&mdash;</span>;
};

// ── Sort header ─────────────────────────────────────────────────────

interface SortHeaderProps {
  label: string;
  field: SortField;
  activeField: SortField;
  direction: SortDirection;
  onSort: (field: SortField) => void;
  className?: string;
}

const SortHeader: React.FC<SortHeaderProps> = ({ label, field, activeField, direction, onSort, className }) => {
  const isActive = activeField === field;
  const Icon = isActive ? (direction === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;

  return (
    <th
      scope="col"
      className={`cursor-pointer px-2.5 font-medium transition-colors select-none hover:text-white/70 md:px-3
        ${className ?? ""}`}
      onClick={() => onSort(field)}
    >
      <span className="inline-flex items-center gap-1">
        {label}
        <Icon className={`h-3 w-3 ${isActive ? "text-white/60" : "text-white/25"}`} />
      </span>
    </th>
  );
};

// ── Desktop row ─────────────────────────────────────────────────────

/** Statuses where clicking navigates to the dashboard (verification data exists). */
const CLICKABLE_STATUSES: Set<MonitoredTokenStatus> = new Set<MonitoredTokenStatus>([
  "in_queue",
  "verifying",
  "verification_complete",
]);

const MonitorRow: React.FC<{
  token: MonitorFeedToken;
  now: number;
  onOpen: (address: string) => void;
  onRetry: (address: string) => void;
}> = memo(({ token, now, onOpen, onRetry }) => {
  const isClickable = CLICKABLE_STATUSES.has(token.status);

  const handleKeyDown = (event: KeyboardEvent<HTMLTableRowElement>): void => {
    if (!isClickable || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    onOpen(token.address);
  };

  return (
    <tr
      role={isClickable ? "link" : undefined}
      tabIndex={isClickable ? 0 : undefined}
      onClick={isClickable ? () => onOpen(token.address) : undefined}
      onKeyDown={handleKeyDown}
      aria-label={isClickable ? `Open report for ${token.symbol}` : undefined}
      className={`group transition-colors ${
        isClickable ? "cursor-pointer focus-visible:ring-2 focus-visible:ring-white/35 focus-visible:outline-none" : ""
        }`}
    >
      <td className="px-2.5 py-5 md:px-3">
        <div className="flex items-center gap-2.5 rounded-md p-1 transition-colors">
          <TokenImage src={token.image ?? undefined} symbol={token.symbol} size="sm" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-white group-hover:text-purple-200">{token.symbol}</p>
            <CopyableAddress address={token.address} className="text-xs text-white/48 hover:text-white/70" />
          </div>
        </div>
      </td>

      <td className="px-2.5 py-5 md:px-3">
        <XAccountCell twitterUrl={token.twitterUrl} twitterHandle={token.twitterHandle} />
      </td>

      <td className="px-2.5 py-5 md:px-3">
        {token.websiteUrl ? (
          <a
            href={token.websiteUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
            className={externalLinkClass}
          >
            {cleanUrl(token.websiteUrl)}
          </a>
        ) : (
          <span className="text-xs text-white/25">&mdash;</span>
        )}
      </td>

      <td className="px-2.5 py-5 text-center text-xs text-white/50 md:px-3">
        {token.marketCapUsd != null ? formatUsd(token.marketCapUsd) : <span className="text-white/25">&mdash;</span>}
      </td>

      <td className="px-2.5 py-5 text-center md:px-3">
        <div className="flex items-center justify-center gap-1.5">
          <TokenStatusBadge status={token.status} />
          {(token.status === "failed" || token.status === "trigger_failed") && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRetry(token.address);
              }}
              className="rounded p-1 text-white/40 transition-colors hover:bg-white/10 hover:text-white/70"
              aria-label={`Retry ${token.symbol}`}
            >
              <RefreshCw className="h-3 w-3" />
            </button>
          )}
        </div>
      </td>

      <td className="px-2.5 py-5 text-right text-xs text-white/45 md:px-3">{formatTime(token.detectedAt, now)}</td>
    </tr>
  );
});
MonitorRow.displayName = "MonitorRow";

// ── Mobile card ─────────────────────────────────────────────────────

const MonitorCard: React.FC<{
  token: MonitorFeedToken;
  now: number;
  onOpen: (address: string) => void;
  onRetry: (address: string) => void;
}> = memo(({ token, now, onOpen, onRetry }) => {
  const isClickable = CLICKABLE_STATUSES.has(token.status);

  return (
    <article
      role={isClickable ? "link" : undefined}
      tabIndex={isClickable ? 0 : undefined}
      aria-label={isClickable ? `Open report for ${token.symbol}` : undefined}
      onClick={isClickable ? () => onOpen(token.address) : undefined}
      onKeyDown={
        isClickable
          ? (e) => {
              if (e.key !== "Enter" && e.key !== " ") return;
              e.preventDefault();
              onOpen(token.address);
            }
          : undefined
      }
      className={`rounded-lg border border-white/10 bg-[#111111] p-3.5 font-mono transition-colors ${
        isClickable
          ? `cursor-pointer focus-visible:ring-2 focus-visible:ring-white/35 focus-visible:outline-none
            active:bg-white/3`
          : ""
        }`}
    >
      {/* Top — token identity + status badge */}
      <div className="mb-2.5 flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <TokenImage src={token.image ?? undefined} symbol={token.symbol} size="sm" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-white">{token.symbol}</p>
            <p className="truncate text-xs text-white/48">{token.name}</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <TokenStatusBadge status={token.status} compact />
          {(token.status === "failed" || token.status === "trigger_failed") && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRetry(token.address);
              }}
              className="rounded p-1 text-white/40 transition-colors hover:bg-white/10 hover:text-white/70"
              aria-label={`Retry ${token.symbol}`}
            >
              <RefreshCw className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Address */}
      <CopyableAddress address={token.address} className="text-xs text-white/62 hover:text-white/80" />

      {/* Mcap + time row */}
      <div className="mt-2.5 flex items-center justify-between">
        <span className="text-xs font-medium text-white/60">
          {token.marketCapUsd != null ? formatUsd(token.marketCapUsd) : "\u2014"}
        </span>
        <span className="text-xs text-white/35">{formatTime(token.detectedAt, now)}</span>
      </div>

      {/* Links row */}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <XAccountCell twitterUrl={token.twitterUrl} twitterHandle={token.twitterHandle} />
        {token.websiteUrl && (
          <a
            href={token.websiteUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className={externalLinkClass}
          >
            {cleanUrl(token.websiteUrl)}
          </a>
        )}
      </div>
    </article>
  );
});
MonitorCard.displayName = "MonitorCard";

// ── Toolbar ─────────────────────────────────────────────────────────

const FILTER_CHIPS: { value: FilterChipStatus; label: string }[] = [
  { value: "monitoring", label: "Monitoring" },
  { value: "in_queue", label: "In Queue" },
  { value: "verifying", label: "Verifying" },
  { value: "verification_complete", label: "Complete" },
  { value: "failed", label: "Failed" },
];

const filterChipClass = [
  "cursor-pointer rounded-md px-3 py-2.5 text-xs font-medium tracking-wide",
  "transition-colors duration-150 sm:px-2.5 sm:py-1",
].join(" ");

interface MonitorToolbarProps {
  search: string;
  onSearchChange: (value: string) => void;
  filterState: MonitorFilterState;
  onFilterChange: (state: MonitorFilterState) => void;
}

export const MonitorToolbar: React.FC<MonitorToolbarProps> = ({
  search,
  onSearchChange,
  filterState,
  onFilterChange,
}) => {
  const isAllSelected = filterState.active.size === 0;

  const toggleChip = (status: FilterChipStatus): void => {
    const next = new Set(filterState.active);
    if (next.has(status)) {
      next.delete(status);
    } else {
      next.add(status);
    }
    onFilterChange({ ...filterState, active: next });
  };

  const clearAll = (): void => {
    onFilterChange(EMPTY_FILTER);
  };

  return (
    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
      <div className="relative w-full sm:max-w-xs sm:flex-1">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-white/30" />
        <Input
          type="text"
          placeholder="Search by name, symbol, address..."
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          className="focus-visible:border-brand h-8 border-white/12 bg-white/3 pl-8 text-xs text-white/80
            placeholder:text-white/30"
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-white/10 bg-white/2 p-0.5">
          <button
            type="button"
            onClick={clearAll}
            className={`${filterChipClass} ${
              isAllSelected ? "bg-white/10 text-white" : "text-white/45 hover:text-white/70" }`}
          >
            All
          </button>
          {FILTER_CHIPS.map((chip) => (
            <button
              key={chip.value}
              type="button"
              onClick={() => toggleChip(chip.value)}
              className={`${filterChipClass} ${
              filterState.active.has(chip.value) ? "bg-white/10 text-white" : "text-white/45 hover:text-white/70" }`}
            >
              {chip.label}
            </button>
          ))}
        </div>

        {filterState.active.has("verification_complete") && (
          <label className="flex cursor-pointer items-center gap-1.5 self-end text-xs text-white/50">
            <input
              type="checkbox"
              checked={filterState.includeNoClaims}
              onChange={(e) => onFilterChange({ ...filterState, includeNoClaims: e.target.checked })}
              className="accent-brand h-3 w-3 rounded"
            />
            Include tokens with no claims
          </label>
        )}
      </div>
    </div>
  );
};

// ── Table ────────────────────────────────────────────────────────────

interface MonitorTableProps {
  tokens: MonitorFeedToken[];
  isConnected: boolean;
  search: string;
  filterState: MonitorFilterState;
  onRetry: (address: string) => void;
  isLoading?: boolean;
}

/** Monitor token table with search, filter, sort, and pagination. */
export const MonitorTable: React.FC<MonitorTableProps> = ({
  tokens,
  isConnected,
  search,
  filterState,
  onRetry,
  isLoading,
}) => {
  const navigate = useNavigate();
  const now = useNow();

  const [sortField, setSortField] = useState<SortField>("detected");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const [page, setPage] = useState(0);

  useEffect(() => setPage(0), [search, filterState, sortField, sortDirection]);

  const handleSort = (field: SortField): void => {
    if (field === sortField) {
      setSortDirection((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDirection(field === "detected" ? "desc" : "asc");
    }
  };

  const processed = useMemo(() => {
    const filtered = filterTokens(tokens, search, filterState);
    return sortTokens(filtered, sortField, sortDirection);
  }, [tokens, search, filterState, sortField, sortDirection]);

  const totalPages = Math.max(1, Math.ceil(processed.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageTokens = processed.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const openReport = useCallback(
    (address: string): void => {
      void navigate({ to: "/dashboard/$address", params: { address }, search: { force: false } });
    },
    [navigate],
  );

  if (isLoading) {
    return (
      <div className="rounded-md border border-white/10 bg-[#111111] px-3 py-10 text-center">
        <p className="text-xs text-white/45">Loading tokens...</p>
      </div>
    );
  }

  if (tokens.length === 0) {
    return (
      <div className="rounded-md border border-white/10 bg-[#111111] px-3 py-10 text-center">
        <p className="text-xs text-white/45">
          {isConnected
            ? "Waiting for tokens... Utility tokens with Twitter + custom website are rare."
            : "Connecting to monitor feed..."}
        </p>
      </div>
    );
  }

  if (processed.length === 0) {
    return (
      <div className="rounded-md border border-white/10 bg-[#111111] px-3 py-8 text-center">
        <p className="text-xs text-white/45">No tokens match your search or filter.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Mobile cards */}
      <div className="space-y-2 lg:hidden">
        {pageTokens.map((token) => (
          <MonitorCard key={token.address} token={token} now={now} onOpen={openReport} onRetry={onRetry} />
        ))}
      </div>

      {/* Desktop table */}
      <div className="hidden overflow-x-auto lg:block">
        <table className="w-full min-w-[720px] table-fixed border-separate border-spacing-0">
          <colgroup>
            <col style={{ width: "20%" }} />
            <col style={{ width: "16%" }} />
            <col style={{ width: "16%" }} />
            <col style={{ width: "16%" }} />
            <col style={{ width: "16%" }} />
            <col style={{ width: "16%" }} />
          </colgroup>
          <thead>
            <tr className="text-left font-mono text-xs tracking-[0.18em] text-white/45 uppercase">
              <th
                scope="col"
                className="rounded-tl-md border-t border-l border-white/10 bg-[#111111] px-2.5 py-3 font-medium md:px-3"
              >
                Name
              </th>
              <th scope="col" className="border-t border-white/10 bg-[#111111] px-2.5 py-3 font-medium md:px-3">
                X Account
              </th>
              <th scope="col" className="border-t border-white/10 bg-[#111111] px-2.5 py-3 font-medium md:px-3">
                Website
              </th>
              <SortHeader
                label="Mcap"
                field="mcap"
                activeField={sortField}
                direction={sortDirection}
                onSort={handleSort}
                className="border-t border-white/10 bg-[#111111] py-3 text-center"
              />
              <th
                scope="col"
                className="border-t border-white/10 bg-[#111111] px-2.5 py-3 text-center font-medium md:px-3"
              >
                Status
              </th>
              <SortHeader
                label="Detected"
                field="detected"
                activeField={sortField}
                direction={sortDirection}
                onSort={handleSort}
                className="rounded-tr-md border-t border-r border-white/10 bg-[#111111] py-3 text-right"
              />
            </tr>
          </thead>
          <tbody
            className="font-mono [&_td]:bg-[#111111] [&>tr:hover>td]:bg-white/2.5 [&>tr:last-child>td]:border-b
              [&>tr:last-child>td]:border-white/10 [&>tr:last-child>td:first-child]:rounded-bl-md
              [&>tr:last-child>td:last-child]:rounded-br-md [&>tr>td]:border-t [&>tr>td]:border-white/8
              [&>tr>td:first-child]:border-l [&>tr>td:first-child]:border-white/10 [&>tr>td:last-child]:border-r
              [&>tr>td:last-child]:border-white/10"
          >
            {pageTokens.map((token) => (
              <MonitorRow key={token.address} token={token} now={now} onOpen={openReport} onRetry={onRetry} />
            ))}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between pt-1">
          <p className="text-xs text-white/40">
            {processed.length} token{processed.length !== 1 && "s"}
            {search || filterState.active.size > 0 ? " matched" : ""}
          </p>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="rounded-md border border-white/10 p-2 text-white/50 transition-colors hover:bg-white/5
                hover:text-white active:bg-white/10 disabled:cursor-not-allowed disabled:opacity-30 sm:p-1.5"
              aria-label="Previous page"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-16 text-center text-xs text-white/50 tabular-nums">
              {safePage + 1} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages - 1}
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              className="rounded-md border border-white/10 p-2 text-white/50 transition-colors hover:bg-white/5
                hover:text-white active:bg-white/10 disabled:cursor-not-allowed disabled:opacity-30 sm:p-1.5"
              aria-label="Next page"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
