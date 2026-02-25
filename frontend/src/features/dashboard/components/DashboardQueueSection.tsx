import { Clock3, Loader2 } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import type { KeyboardEvent } from "react";

import type { QueueJobSummary } from "../../../api/types";
import { formatDuration, shortenAddress } from "../../../utils/string";
import { useQueueStatus } from "../../queue/hooks/useQueueStatus";

const STATUS_CLASS: Record<QueueJobSummary["status"], string> = {
  waiting: "border-purple-400/30 bg-purple-500/10 text-purple-200",
  active: "border-purple-500/45 bg-purple-500/15 text-purple-200",
  completed: "border-emerald-400/30 bg-emerald-500/10 text-emerald-300",
  failed: "border-red-400/30 bg-red-500/10 text-red-300",
};

const STATUS_LABEL: Record<QueueJobSummary["status"], string> = {
  waiting: "Queued",
  active: "Verification In Progress",
  completed: "Analysis Complete",
  failed: "Failed",
};

const getJobsInDisplayOrder = (jobs: {
  active: QueueJobSummary[];
  waiting: QueueJobSummary[];
  completed: QueueJobSummary[];
}): QueueJobSummary[] => {
  return [...jobs.active, ...jobs.waiting, ...jobs.completed];
};

const QueueRow: React.FC<{ job: QueueJobSummary; onOpen: (address: string) => void }> = ({ job, onOpen }) => {
  const statusClass = STATUS_CLASS[job.status];
  const statusLabel = STATUS_LABEL[job.status];
  const progress = job.progress;
  const showEstimate = job.status !== "completed" && job.estimatedTimeMs !== undefined && job.estimatedTimeMs > 0;

  const handleKeyDown = (event: KeyboardEvent<HTMLTableRowElement>): void => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    onOpen(job.tokenAddress);
  };

  return (
    <tr
      role="link"
      tabIndex={0}
      onClick={() => onOpen(job.tokenAddress)}
      onKeyDown={handleKeyDown}
      aria-label={`Open verification report for ${job.tokenSymbol ?? "token"}`}
      className="group cursor-pointer border-t border-white/8 transition-colors hover:bg-white/[0.015]
        focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35"
    >
      <td className="px-2.5 py-2.5 md:px-3">
        <div className="flex items-center gap-2.5 rounded-md p-1 transition-colors">
          {job.tokenImage ? (
            <img src={job.tokenImage} alt="" className="h-8 w-8 rounded-full object-cover" />
          ) : (
            <div
              className="bg-surface-3 flex h-8 w-8 items-center justify-center rounded-full text-[10px]
                text-white/50"
            >
              {(job.tokenSymbol ?? "?").slice(0, 2)}
            </div>
          )}
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-white group-hover:text-purple-200">
              {job.tokenSymbol ?? "TKN"}
            </p>
            <p className="truncate text-xs text-white/48">{job.tokenName ?? "Unknown token"}</p>
          </div>
        </div>
      </td>
      <td className="px-2.5 py-2.5 font-mono text-xs text-white/70 md:px-3">{shortenAddress(job.tokenAddress)}</td>
      <td className="px-2.5 py-2.5 md:px-3">
        <div className="flex flex-col gap-1">
          <span
            className={[
              "inline-flex w-fit items-center rounded-md border px-2.5 py-0.5 text-[10px] font-medium",
              statusClass,
            ].join(" ")}
          >
            {job.status === "active" && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            {statusLabel}
          </span>
          {progress && (
            <span className="text-[10px] text-white/55">
              {progress.completedClaims}/{progress.totalClaims} claims verified
            </span>
          )}
          {job.queuePosition && job.status === "waiting" && (
            <span className="text-[10px] text-white/45">Position #{job.queuePosition}</span>
          )}
        </div>
      </td>
      <td className="px-2.5 py-2.5 text-right text-xs text-white/62 md:px-3">
        {showEstimate ? (
          <span className="inline-flex items-center gap-1">
            <Clock3 className="h-3 w-3 text-white/40" />
            {`~${formatDuration(job.estimatedTimeMs!)}`}
          </span>
        ) : (
          "—"
        )}
      </td>
    </tr>
  );
};

/** Queue table rendered in the dashboard footer area. */
export const DashboardQueueSection: React.FC = () => {
  const navigate = useNavigate();
  const { data, isLoading } = useQueueStatus();
  const openReport = (address: string): void => {
    void navigate({ to: "/dashboard/$address", params: { address }, search: { force: false } });
  };

  if (isLoading && !data) {
    return (
      <div className="rounded-md border border-white/10 bg-[#111111] px-3 py-6">
        <p className="text-xs text-white/55">Loading queue data...</p>
        <p className="mt-1 text-[10px] text-white/40">Active, waiting, and recent jobs will appear here.</p>
      </div>
    );
  }

  const jobs = data ? getJobsInDisplayOrder(data) : [];
  if (jobs.length === 0) {
    return (
      <div className="rounded-md border border-white/10 bg-[#111111] px-3 py-10 text-center">
        <p className="text-xs text-white/45">No verification jobs in the queue.</p>
      </div>
    );
  }

  return (
    <>
      <div className="space-y-2 md:hidden">
        {jobs.map((job) => {
          const statusClass = STATUS_CLASS[job.status];
          const statusLabel = STATUS_LABEL[job.status];
          const progress = job.progress;
          const showEstimate =
            job.status !== "completed" && job.estimatedTimeMs !== undefined && job.estimatedTimeMs > 0;

          return (
            <article
              key={job.jobId}
              role="link"
              tabIndex={0}
              aria-label={`Open verification report for ${job.tokenSymbol ?? "token"}`}
              onClick={() => openReport(job.tokenAddress)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                openReport(job.tokenAddress);
              }}
              className="cursor-pointer rounded-md border border-white/10 bg-[#111111] p-3 font-mono
                transition-colors hover:bg-white/[0.015] focus-visible:outline-none focus-visible:ring-2
                focus-visible:ring-white/35"
            >
              <div className="mb-2 flex items-start justify-between gap-2">
                <div className="min-w-0 rounded-sm p-0.5">
                  <p className="truncate text-sm font-semibold text-white">{job.tokenSymbol ?? "TKN"}</p>
                  <p className="truncate text-[11px] text-white/48">{job.tokenName ?? "Unknown token"}</p>
                </div>

                <span
                  className={[
                    "inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-medium",
                    statusClass,
                  ].join(" ")}
                >
                  {job.status === "active" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                  {statusLabel}
                </span>
              </div>

              <p className="text-[10px] text-white/62">CA: {shortenAddress(job.tokenAddress)}</p>
              {progress && (
                <p className="mt-1 text-[10px] text-white/55">
                  {progress.completedClaims}/{progress.totalClaims} claims verified
                </p>
              )}
              {job.queuePosition && job.status === "waiting" && (
                <p className="mt-1 text-[10px] text-white/45">Position #{job.queuePosition}</p>
              )}
              {showEstimate && (
                <p className="mt-1 inline-flex items-center gap-1 text-[10px] text-white/55">
                  <Clock3 className="h-3 w-3 text-white/40" />
                  {`~${formatDuration(job.estimatedTimeMs!)}`}
                </p>
              )}
            </article>
          );
        })}
      </div>

      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[680px] table-auto border-collapse">
          <thead>
            <tr className="text-left font-mono text-[10px] tracking-[0.18em] text-white/45 uppercase">
              <th scope="col" className="px-2.5 pb-2.5 font-medium md:px-3">
                Token
              </th>
              <th scope="col" className="px-2.5 pb-2.5 font-medium md:px-3">
                Contract Address
              </th>
              <th scope="col" className="px-2.5 pb-2.5 font-medium md:px-3">
                Status
              </th>
              <th scope="col" className="px-2.5 pb-2.5 text-right font-medium md:px-3">
                Est. Time
              </th>
            </tr>
          </thead>
          <tbody className="rounded-md border border-white/10 bg-[#111111] font-mono">
            {jobs.map((job) => (
              <QueueRow key={job.jobId} job={job} onOpen={openReport} />
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
};
