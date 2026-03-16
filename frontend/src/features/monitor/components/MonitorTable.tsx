import { useNavigate } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { type KeyboardEvent, memo, useEffect, useMemo, useState } from "react";

import { CopyableAddress } from "../../../components/CopyableAddress";
import { StatusBadge } from "../../../components/StatusBadge";
import { TokenImage } from "../../../components/TokenImage";
import { Input } from "../../../components/ui/input";
import { cleanUrl } from "../../../utils/string";
import type { MonitorFeedToken } from "../types";

// ── Types ───────────────────────────────────────────────────────────

type SortDirection = "asc" | "desc";

const PAGE_SIZE = 20;

// ── Helpers ─────────────────────────────────────────────────────────

const formatTime = (iso: string, now: number): string => {
  const diffMs = now - new Date(iso).getTime();
  const diffSec = Math.round(diffMs / 1000);

  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
};

const useNow = (): number => {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(id);
  }, []);

  return now;
};

const externalLinkClass = "text-xs text-white/60 transition-colors hover:text-brand hover:underline underline-offset-2";

// ── Filtering + sorting ─────────────────────────────────────────────

const filterTokens = (tokens: MonitorFeedToken[], search: string): MonitorFeedToken[] => {
  if (!search) return tokens;

  const q = search.toLowerCase();
  return tokens.filter(
    (t) =>
      t.symbol.toLowerCase().includes(q) ||
      t.name.toLowerCase().includes(q) ||
      t.address.toLowerCase().includes(q) ||
      t.websiteUrl.toLowerCase().includes(q) ||
      (t.twitterHandle && t.twitterHandle.toLowerCase().includes(q)),
  );
};

const sortTokens = (tokens: MonitorFeedToken[], direction: SortDirection): MonitorFeedToken[] => {
  const sorted = [...tokens];
  const dir = direction === "asc" ? 1 : -1;
  sorted.sort((a, b) => (new Date(a.detectedAt).getTime() - new Date(b.detectedAt).getTime()) * dir);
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

// ── Desktop row ─────────────────────────────────────────────────────

const MonitorRow: React.FC<{ token: MonitorFeedToken; now: number; onOpen: (address: string) => void }> = memo(
  ({ token, now, onOpen }) => {
    const handleKeyDown = (event: KeyboardEvent<HTMLTableRowElement>): void => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      onOpen(token.address);
    };

    return (
      <tr
        role="link"
        tabIndex={0}
        onClick={() => onOpen(token.address)}
        onKeyDown={handleKeyDown}
        aria-label={`Open report for ${token.symbol}`}
        className="group cursor-pointer transition-colors focus-visible:ring-2 focus-visible:ring-white/35
          focus-visible:outline-none"
      >
        <td className="px-2.5 py-5 md:px-3">
          <div className="flex items-center gap-2.5 rounded-md p-1 transition-colors">
            <TokenImage src={token.image ?? undefined} symbol={token.symbol} size="sm" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-white group-hover:text-purple-200">{token.symbol}</p>
              <CopyableAddress address={token.address} className="text-[11px] text-white/48 hover:text-white/70" />
            </div>
          </div>
        </td>

        <td className="px-2.5 py-5 md:px-3">
          <XAccountCell twitterUrl={token.twitterUrl} twitterHandle={token.twitterHandle} />
        </td>

        <td className="px-2.5 py-5 md:px-3">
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
        </td>

        <td className="px-2.5 py-5 md:px-3">
          <StatusBadge variant="purple" className="w-fit px-2.5 py-0.5 text-xs">
            Monitoring
          </StatusBadge>
        </td>

        <td className="px-2.5 py-5 text-right text-xs text-white/45 md:px-3">{formatTime(token.detectedAt, now)}</td>
      </tr>
    );
  },
);
MonitorRow.displayName = "MonitorRow";

// ── Mobile card ─────────────────────────────────────────────────────

const MonitorCard: React.FC<{ token: MonitorFeedToken; now: number; onOpen: (address: string) => void }> = memo(
  ({ token, now, onOpen }) => (
    <article
      role="link"
      tabIndex={0}
      aria-label={`Open report for ${token.symbol}`}
      onClick={() => onOpen(token.address)}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        onOpen(token.address);
      }}
      className="cursor-pointer rounded-md border border-white/10 bg-[#111111] p-3 font-mono transition-colors
        hover:bg-white/1.5 focus-visible:ring-2 focus-visible:ring-white/35 focus-visible:outline-none"
    >
      <div className="mb-2 flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5 rounded-sm p-0.5">
          <TokenImage src={token.image ?? undefined} symbol={token.symbol} size="sm" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-white">{token.symbol}</p>
            <p className="truncate text-xs text-white/48">{token.name}</p>
          </div>
        </div>
        <StatusBadge variant="purple" className="px-2 py-0.5 text-xs">
          Monitoring
        </StatusBadge>
      </div>

      <CopyableAddress address={token.address} className="text-xs text-white/62 hover:text-white/80" />

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-white/55">
        {token.twitterHandle && token.twitterUrl && (
          <a
            href={token.twitterUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className={externalLinkClass}
          >
            @{token.twitterHandle}
          </a>
        )}
        {!token.twitterHandle && token.twitterUrl && (
          <a
            href={token.twitterUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className={externalLinkClass}
          >
            Community
          </a>
        )}
        <a
          href={token.websiteUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className={externalLinkClass}
        >
          {cleanUrl(token.websiteUrl)}
        </a>
        <span className="text-white/40">{formatTime(token.detectedAt, now)}</span>
      </div>
    </article>
  ),
);
MonitorCard.displayName = "MonitorCard";

// ── Toolbar (exported for page-level layout) ────────────────────────

interface MonitorToolbarProps {
  search: string;
  onSearchChange: (value: string) => void;
}

export const MonitorToolbar: React.FC<MonitorToolbarProps> = ({ search, onSearchChange }) => (
  <div className="relative max-w-xs">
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
);

// ── Table ────────────────────────────────────────────────────────────

interface MonitorTableProps {
  tokens: MonitorFeedToken[];
  isConnected: boolean;
  search: string;
}

/** Live token feed table with search, sort, and pagination. */
export const MonitorTable: React.FC<MonitorTableProps> = ({ tokens, isConnected, search }) => {
  const navigate = useNavigate();
  const now = useNow();

  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const [page, setPage] = useState(0);

  useEffect(() => setPage(0), [search, sortDirection]);

  const processed = useMemo(() => {
    const filtered = filterTokens(tokens, search);
    return sortTokens(filtered, sortDirection);
  }, [tokens, search, sortDirection]);

  const totalPages = Math.max(1, Math.ceil(processed.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageTokens = processed.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const openReport = (address: string): void => {
    void navigate({ to: "/dashboard/$address", params: { address }, search: { force: false } });
  };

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
        <p className="text-xs text-white/45">No tokens match your search.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Mobile cards */}
      <div className="space-y-2 md:hidden">
        {pageTokens.map((token) => (
          <MonitorCard key={token.address} token={token} now={now} onOpen={openReport} />
        ))}
      </div>

      {/* Desktop table */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[640px] table-fixed border-separate border-spacing-0">
          <colgroup>
            <col style={{ width: "28%" }} />
            <col style={{ width: "20%" }} />
            <col style={{ width: "20%" }} />
            <col style={{ width: "16%" }} />
            <col style={{ width: "16%" }} />
          </colgroup>
          <thead>
            <tr className="text-left font-mono text-xs tracking-[0.18em] text-white/45 uppercase">
              <th scope="col" className="px-2.5 pb-2.5 font-medium md:px-3">
                Name
              </th>
              <th scope="col" className="px-2.5 pb-2.5 font-medium md:px-3">
                X Account
              </th>
              <th scope="col" className="px-2.5 pb-2.5 font-medium md:px-3">
                Website
              </th>
              <th scope="col" className="px-2.5 pb-2.5 font-medium md:px-3">
                Status
              </th>
              <th
                scope="col"
                className="cursor-pointer px-2.5 pb-2.5 text-right font-medium transition-colors select-none
                  hover:text-white/70 md:px-3"
                onClick={() => setSortDirection((d) => (d === "asc" ? "desc" : "asc"))}
              >
                Detected {sortDirection === "asc" ? "\u2191" : "\u2193"}
              </th>
            </tr>
          </thead>
          <tbody
            className="font-mono [&_td]:bg-[#111111] [&>tr:first-child>td]:border-t
              [&>tr:first-child>td]:border-white/10 [&>tr:first-child>td:first-child]:rounded-tl-md
              [&>tr:first-child>td:last-child]:rounded-tr-md [&>tr:hover>td]:bg-white/2.5 [&>tr:last-child>td]:border-b
              [&>tr:last-child>td]:border-white/10 [&>tr:last-child>td:first-child]:rounded-bl-md
              [&>tr:last-child>td:last-child]:rounded-br-md [&>tr:not(:first-child)>td]:border-t
              [&>tr:not(:first-child)>td]:border-white/8 [&>tr>td:first-child]:border-l
              [&>tr>td:first-child]:border-white/10 [&>tr>td:last-child]:border-r [&>tr>td:last-child]:border-white/10"
          >
            {pageTokens.map((token) => (
              <MonitorRow key={token.address} token={token} now={now} onOpen={openReport} />
            ))}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between pt-1">
          <p className="text-xs text-white/40">
            {processed.length} token{processed.length !== 1 && "s"}
            {search ? " matched" : ""}
          </p>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="rounded-md border border-white/10 p-1.5 text-white/50 transition-colors hover:bg-white/5
                hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
              aria-label="Previous page"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-[4rem] text-center text-xs text-white/50 tabular-nums">
              {safePage + 1} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages - 1}
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              className="rounded-md border border-white/10 p-1.5 text-white/50 transition-colors hover:bg-white/5
                hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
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
