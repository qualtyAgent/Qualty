import { RefreshCw } from "lucide-react";
import { type KeyboardEvent, memo } from "react";

import { CopyableAddress } from "../../../components/CopyableAddress";
import { TokenImage } from "../../../components/TokenImage";
import { cleanUrl, formatUsd } from "../../../utils/string";
import type { MonitorFeedToken } from "../types";
import { CLICKABLE_STATUSES, externalLinkClass, formatTime } from "./monitor-table.utils";
import { TokenStatusBadge } from "./TokenStatusBadge";
import { XAccountCell } from "./XAccountCell";

export const MonitorCard: React.FC<{
  token: MonitorFeedToken;
  now: number;
  onOpen: (address: string) => void;
  onRetry: (address: string) => void;
}> = memo(({ token, now, onOpen, onRetry }) => {
  const isClickable = CLICKABLE_STATUSES.has(token.status);

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (!isClickable || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    onOpen(token.address);
  };

  return (
    <article
      role={isClickable ? "link" : undefined}
      tabIndex={isClickable ? 0 : undefined}
      aria-label={isClickable ? `Open report for ${token.symbol}` : undefined}
      onClick={isClickable ? () => onOpen(token.address) : undefined}
      onKeyDown={handleKeyDown}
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
