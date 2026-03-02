import { formatDuration } from "../../../utils/string";
import { useVerificationStore } from "../store";

/**
 * Job status card — shows queue position or verification progress.
 *
 * Reads `jobId`, `jobData`, `isQueued`, and `isCompleted` directly from the
 * Zustand verification store and renders itself only when stage 3 is queued
 * or actively running. Returns `null` otherwise — no conditional rendering
 * needed in the parent.
 */
export const JobStatusCard: React.FC = () => {
  const jobId = useVerificationStore((s) => s.jobId);
  const job = useVerificationStore((s) => s.jobData);
  const isQueued = useVerificationStore((s) => s.isQueued);
  const isCompleted = useVerificationStore((s) => s.isCompleted);
  const isJobFailed = useVerificationStore((s) => s.isJobFailed);

  // Only visible while stage 3 is queued/active — hide on completion or failure
  if (!isQueued || isCompleted || isJobFailed || !jobId) return null;

  // Derive display values from job data
  const isActive = job?.status === "active";
  const isWaiting = !job || job.status === "waiting";
  const progress = job?.progress;
  const estimate = job?.estimatedTimeMs;

  return (
    <div className="rounded-md border border-purple-500/25 bg-purple-500/6 p-3 font-mono">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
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
              <span className="font-mono text-xs font-medium text-white/90">
                Verifying claims {progress.completedClaims}/{progress.totalClaims}
              </span>
            ) : isWaiting && job?.queuePosition ? (
              <span className="font-mono text-xs font-medium text-white/90">Queue position #{job.queuePosition}</span>
            ) : isWaiting ? (
              <span className="font-mono text-xs font-medium text-white/90">Waiting in queue...</span>
            ) : (
              <span className="font-mono text-xs font-medium text-white/90">Processing...</span>
            )}

            {/* Estimated time */}
            {estimate !== undefined && estimate > 0 && (
              <span className="ml-1.5 font-mono text-xs text-white/40">~{formatDuration(estimate)}</span>
            )}
          </div>
        </div>

        {/* Scroll to the queue section on the current page */}
        <a
          href="#dashboard-queue"
          className="font-mono text-xs text-purple-200/80 transition-colors hover:text-purple-200"
        >
          Moved to Queue &rarr;
        </a>
      </div>

      {/* Progress bar — only shown when actively processing */}
      {isActive && progress && progress.totalClaims > 0 && (
        <div className="mt-2.5 h-1 w-full overflow-hidden rounded-sm bg-white/10">
          <div
            className="h-full rounded-sm bg-purple-500 transition-all duration-500"
            style={{ width: `${(progress.completedClaims / progress.totalClaims) * 100}%` }}
          />
        </div>
      )}

      {/* Job ID for debugging */}
      <p className="mt-2 font-mono text-[10px] text-purple-100/35">Job {jobId}</p>
    </div>
  );
};
