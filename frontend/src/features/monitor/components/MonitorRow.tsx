import { RefreshCw } from "lucide-react";
import { type KeyboardEvent, memo } from "react";

import { CopyableAddress } from "../../../components/CopyableAddress";
import { TokenImage } from "../../../components/TokenImage";
import { cleanUrl, formatUsd } from "../../../utils/string";
import type { MonitorFeedToken } from "../types";
import { CLICKABLE_STATUSES, externalLinkClass, formatTime } from "./monitor-table.utils";
import { TokenStatusBadge } from "./TokenStatusBadge";
import { XAccountCell } from "./XAccountCell";

export const MonitorRow: React.FC<{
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
