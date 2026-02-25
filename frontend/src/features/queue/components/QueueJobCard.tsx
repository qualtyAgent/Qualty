import { useState } from "react";
import { Link } from "@tanstack/react-router";

import type { QueueJobSummary } from "../../../api/types";
import { CopyableAddress } from "../../../components/CopyableAddress";
import { formatDuration, shortenAddress } from "../../../utils/string";

interface QueueJobCardProps {
  /** Job summary data from the queue status endpoint. */
  job: QueueJobSummary;
}

/**
 * Colored status badge — each job state gets a distinct color
 * so users can quickly scan the queue at a glance.
 */
const StatusBadge: React.FC<{ status: QueueJobSummary["status"] }> = ({ status }) => {
  const styles: Record<QueueJobSummary["status"], string> = {
    waiting: "border-white/15 text-white/50",
    active: "border-purple-500/40 text-purple-300",
    completed: "border-green-500/30 text-green-400",
    failed: "border-red-500/30 text-red-400",
  };

  return (
    <span
      className={`rounded-full border px-2.5 py-0.5 text-[10px] font-medium tracking-wider uppercase ${styles[status]}`}
    >
      {status}
    </span>
  );
};

/**
 * Single job row in the queue list.
 *
 * Shows token image, name/symbol, shortened address with copy button,
 * X/Twitter handle, status badge, progress info, and estimated time.
 * Clicking anywhere navigates to `/dashboard/:address` for full details.
 */
export const QueueJobCard: React.FC<QueueJobCardProps> = ({ job }) => {
  // Track whether the token image failed to load — show symbol fallback instead
  const [imgError, setImgError] = useState(false);

  const hasImage = job.tokenImage && !imgError;
  // Display name: token name if available, otherwise the shortened address
  const displayName = job.tokenName ?? shortenAddress(job.tokenAddress);
  const progress = job.progress;

  return (
    <Link
      to="/dashboard/$address"
      params={{ address: job.tokenAddress }}
      search={{ force: false }}
      className="bg-surface-1 hover:bg-surface-2 flex items-center gap-4 rounded-xl border border-white/6 p-4
        transition-colors"
    >
      {/* Token image or symbol fallback */}
      {hasImage ? (
        <img
          src={job.tokenImage}
          alt=""
          className="bg-surface-3 h-10 w-10 shrink-0 rounded-lg object-cover"
          onError={() => setImgError(true)}
        />
      ) : (
        <div
          className="bg-surface-3 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-xs font-semibold
            text-gray-500"
        >
          {job.tokenSymbol?.slice(0, 2) ?? "?"}
        </div>
      )}

      {/* Name, symbol, address, and twitter handle */}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-sm font-medium text-white">{displayName}</span>
          {job.tokenSymbol && <span className="text-brand text-xs font-medium">${job.tokenSymbol}</span>}
        </div>
        <div className="flex items-center gap-3">
          {/* Shortened address — clicking text or icon copies the full CA */}
          <CopyableAddress address={job.tokenAddress} className="text-[11px] text-white/30 hover:text-white/50" />
          {/* X/Twitter handle — opens profile in new tab */}
          {job.twitterHandle && (
            <a
              href={`https://x.com/${job.twitterHandle.replace(/^@/, "")}`}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="hidden text-[11px] text-white/30 transition-colors hover:text-white/50 sm:inline"
            >
              {job.twitterHandle}
            </a>
          )}
        </div>
      </div>

      {/* BullMQ job ID — useful for debugging and support */}
      <span className="text-[11px] text-white/20">{job.jobId}</span>

      {/* Queue position for waiting jobs */}
      {job.status === "waiting" && job.queuePosition && (
        <span className="hidden text-xs text-white/30 sm:block">#{job.queuePosition}</span>
      )}

      {/* Claim count */}
      <span className="hidden text-[11px] text-white/30 sm:block">
        {job.claimCount} claim{job.claimCount !== 1 ? "s" : ""}
      </span>

      {/* Progress info — mini bar + fraction for active jobs */}
      {job.status === "active" && progress && (
        <div className="hidden items-center gap-2 sm:flex">
          <div className="h-1 w-16 overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-purple-500 transition-all duration-500"
              style={{
                width: `${progress.totalClaims > 0 ? (progress.completedClaims / progress.totalClaims) * 100 : 0}%`,
              }}
            />
          </div>
          <span className="text-[11px] text-white/40">
            {progress.completedClaims}/{progress.totalClaims}
          </span>
        </div>
      )}

      {/* Estimated time remaining */}
      {job.estimatedTimeMs !== undefined && job.estimatedTimeMs > 0 && (
        <span className="hidden text-[11px] text-white/30 md:block">~{formatDuration(job.estimatedTimeMs)}</span>
      )}

      {/* Status badge */}
      <StatusBadge status={job.status} />
    </Link>
  );
};
