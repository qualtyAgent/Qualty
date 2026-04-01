import { useNavigate } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback } from "react";

import type { MonitorFeedToken } from "../types";
import { type SortDirection, type SortField, useNow } from "./monitor-table.utils";
import { MonitorCard } from "./MonitorCard";
import { MonitorRow } from "./MonitorRow";
import { SortHeader } from "./SortHeader";

export const PAGE_SIZE = 20;

/** Sort state — owned by the parent page. */
export interface MonitorTableSort {
  field: SortField | null;
  direction: SortDirection;
  onSort: (field: SortField) => void;
  /** Which fields show sort controls — defaults to all when omitted. */
  sortableFields?: SortField[];
}

/** Server-side pagination state (history only). */
export interface MonitorTablePagination {
  totalPages: number;
  currentPage: number;
  onPageChange: (page: number) => void;
  totalCount?: number;
}

interface MonitorTableProps {
  tokens: MonitorFeedToken[];
  /** Total number of tokens before filtering — used to distinguish "no data" from "no matches". */
  unfilteredCount?: number;
  onRetry: (address: string) => void;
  isLoading?: boolean;
  emptyMessage?: string;
  noMatchesMessage?: string;
  loadingMessage?: string;
  sort?: MonitorTableSort;
  pagination?: MonitorTablePagination;
}

/** Presentational monitor token table with optional sort headers and pagination. */
export const MonitorTable: React.FC<MonitorTableProps> = ({
  tokens,
  unfilteredCount,
  onRetry,
  isLoading,
  emptyMessage = "No tokens to display.",
  noMatchesMessage = "No tokens match your search or filter.",
  loadingMessage = "Loading tokens...",
  sort,
  pagination,
}) => {
  const navigate = useNavigate();
  const now = useNow();

  const sortField = sort?.field ?? null;
  const sortDirection = sort?.direction ?? "desc";
  const handleSort = sort?.onSort ?? (() => {});
  const sortable = sort?.sortableFields ? new Set(sort.sortableFields) : null;

  const openReport = useCallback(
    (address: string): void => {
      void navigate({ to: "/dashboard/$address", params: { address }, search: { force: false } });
    },
    [navigate],
  );

  if (isLoading) {
    return (
      <div className="rounded-md border border-white/10 bg-[#111111] px-3 py-10 text-center">
        <p className="text-xs text-white/45">{loadingMessage}</p>
      </div>
    );
  }

  if (tokens.length === 0) {
    const message = unfilteredCount != null && unfilteredCount > 0 ? noMatchesMessage : emptyMessage;
    return (
      <div className="rounded-md border border-white/10 bg-[#111111] px-3 py-10 text-center">
        <p className="text-xs text-white/45">{message}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Mobile cards */}
      <div className="space-y-2 lg:hidden">
        {tokens.map((token) => (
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
              {sortable === null || sortable.has("mcap") ? (
                <SortHeader
                  label="Mcap"
                  field="mcap"
                  activeField={sortField}
                  direction={sortDirection}
                  onSort={handleSort}
                  className="border-t border-white/10 bg-[#111111] py-3 text-center"
                />
              ) : (
                <th
                  scope="col"
                  className="border-t border-white/10 bg-[#111111] px-2.5 py-3 text-center font-medium md:px-3"
                >
                  Mcap
                </th>
              )}
              <th
                scope="col"
                className="border-t border-white/10 bg-[#111111] px-2.5 py-3 text-center font-medium md:px-3"
              >
                Status
              </th>
              {sortable === null || sortable.has("detected") ? (
                <SortHeader
                  label="Detected"
                  field="detected"
                  activeField={sortField}
                  direction={sortDirection}
                  onSort={handleSort}
                  className="rounded-tr-md border-t border-r border-white/10 bg-[#111111] py-3 text-right"
                />
              ) : (
                <th
                  scope="col"
                  className="rounded-tr-md border-t border-r border-white/10 bg-[#111111] px-2.5 py-3 text-right
                    font-medium md:px-3"
                >
                  Detected
                </th>
              )}
            </tr>
          </thead>
          <tbody
            className="font-mono [&_td]:bg-[#111111] [&>tr:hover>td]:bg-white/2.5 [&>tr:last-child>td]:border-b
              [&>tr:last-child>td]:border-white/10 [&>tr:last-child>td:first-child]:rounded-bl-md
              [&>tr:last-child>td:last-child]:rounded-br-md [&>tr>td]:border-t [&>tr>td]:border-white/8
              [&>tr>td:first-child]:border-l [&>tr>td:first-child]:border-white/10 [&>tr>td:last-child]:border-r
              [&>tr>td:last-child]:border-white/10"
          >
            {tokens.map((token) => (
              <MonitorRow key={token.address} token={token} now={now} onOpen={openReport} onRetry={onRetry} />
            ))}
          </tbody>
        </table>
      </div>

      {/* Pagination — only for server-paginated mode */}
      {pagination && pagination.totalPages > 1 && (
        <Pagination
          totalPages={pagination.totalPages}
          currentPage={pagination.currentPage}
          onPageChange={pagination.onPageChange}
          totalCount={pagination.totalCount}
        />
      )}
    </div>
  );
};

// ── Pagination ────────────────────────────────────────────────────────

interface PaginationProps {
  totalPages: number;
  currentPage: number;
  onPageChange: (page: number) => void;
  totalCount?: number;
}

const Pagination: React.FC<PaginationProps> = ({ totalPages, currentPage, onPageChange, totalCount }) => (
  <div className="flex items-center justify-between pt-1">
    {totalCount != null ? (
      <p className="ml-1 text-xs text-white/40 tabular-nums">
        {totalCount.toLocaleString()} token{totalCount !== 1 && "s"}
      </p>
    ) : (
      <div />
    )}
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        disabled={currentPage === 0}
        onClick={() => onPageChange(Math.max(0, currentPage - 1))}
        className="rounded-md border border-white/10 p-2 text-white/50 transition-colors hover:bg-white/5
          hover:text-white active:bg-white/10 disabled:cursor-not-allowed disabled:opacity-30 sm:p-1.5"
        aria-label="Previous page"
      >
        <ChevronLeft className="h-3.5 w-3.5" />
      </button>
      <span className="min-w-16 text-center text-xs text-white/50 tabular-nums">
        {currentPage + 1} / {totalPages}
      </span>
      <button
        type="button"
        disabled={currentPage >= totalPages - 1}
        onClick={() => onPageChange(Math.min(totalPages - 1, currentPage + 1))}
        className="rounded-md border border-white/10 p-2 text-white/50 transition-colors hover:bg-white/5
          hover:text-white active:bg-white/10 disabled:cursor-not-allowed disabled:opacity-30 sm:p-1.5"
        aria-label="Next page"
      >
        <ChevronRight className="h-3.5 w-3.5" />
      </button>
    </div>
  </div>
);
