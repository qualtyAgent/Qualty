import { Link } from "@tanstack/react-router";

import type { QueueJobSummary } from "../../../api/types";
import { formatDuration } from "../../../utils/string";

interface JobStatusCardProps {
  /** BullMQ job ID. */
  jobId: string;
  /** Live job data from polling (null while first fetch is loading). */
  job: QueueJobSummary | null;
}

/**
 * Job status card — shows queue position or verification progress.
 *
 * Displayed on the `/dashboard/:address` page while stage 3 (browser
 * verification) is queued or actively running. Styled as a single
 * card with a status badge, progress info, and a link to the queue page.
 */
export const JobStatusCard: React.FC<JobStatusCardProps> = ({ jobId, job }) => {
  // Derive display values from job data
  const isActive = job?.status === "active";
  const isWaiting = !job || job.status === "waiting";
  const progress = job?.progress;
  const estimate = job?.estimatedTimeMs;

  return (
    <div className="bg-surface-2 rounded-xl border border-white/6 p-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          {/* Status indicator dot */}
          {isActive ? (
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-purple-400 opacity-75" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-purple-500" />
            </span>
          ) : (
            <span className="h-2.5 w-2.5 rounded-full bg-white/25" />
          )}

          {/* Status text */}
          <div>
            {isActive && progress ? (
              <span className="text-sm font-medium text-white/90">
                Verifying claim {progress.completedClaims + 1} of {progress.totalClaims}
              </span>
            ) : isWaiting && job?.queuePosition ? (
              <span className="text-sm font-medium text-white/90">Queue position #{job.queuePosition}</span>
            ) : isWaiting ? (
              <span className="text-sm font-medium text-white/90">Waiting in queue...</span>
            ) : (
              <span className="text-sm font-medium text-white/90">Processing...</span>
            )}

            {/* Estimated time */}
            {estimate !== undefined && estimate > 0 && (
              <span className="ml-2 text-xs text-white/40">~{formatDuration(estimate)}</span>
            )}
          </div>
        </div>

        {/* Link to queue page */}
        <Link to="/queue" className="text-xs text-purple-300/70 transition-colors hover:text-purple-300">
          View Queue &rarr;
        </Link>
      </div>

      {/* Progress bar — only shown when actively processing */}
      {isActive && progress && progress.totalClaims > 0 && (
        <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-white/10">
          <div
            className="h-full rounded-full bg-purple-500 transition-all duration-500"
            style={{ width: `${(progress.completedClaims / progress.totalClaims) * 100}%` }}
          />
        </div>
      )}

      {/* Job ID for debugging */}
      <p className="mt-2 font-mono text-[10px] text-white/20">Job {jobId}</p>
    </div>
  );
};
