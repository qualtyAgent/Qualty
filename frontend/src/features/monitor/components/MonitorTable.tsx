import { useNavigate } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import type { MonitorFilterState } from "../filter";
import type { MonitorFeedToken } from "../types";
import { filterTokens, type SortDirection, type SortField, sortTokens, useNow } from "./monitor-table.utils";
import { MonitorCard } from "./MonitorCard";
import { MonitorRow } from "./MonitorRow";
import { SortHeader } from "./SortHeader";

export const PAGE_SIZE = 20;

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

  const [sortField, setSortField] = useState<SortField | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const [page, setPage] = useState(0);

  useEffect(() => setPage(0), [search, filterState, sortField, sortDirection]);

  const handleSort = (field: SortField): void => {
    if (field !== sortField) {
      // New field — start with its default direction
      setSortField(field);
      setSortDirection(field === "detected" ? "desc" : "asc");
    } else if (sortDirection === (field === "detected" ? "desc" : "asc")) {
      // At default direction — flip
      setSortDirection(sortDirection === "asc" ? "desc" : "asc");
    } else {
      // At flipped direction — clear sort
      setSortField(null);
    }
  };

  const processed = useMemo(() => {
    const filtered = filterTokens(tokens, search, filterState);
    return sortField ? sortTokens(filtered, sortField, sortDirection) : filtered;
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
