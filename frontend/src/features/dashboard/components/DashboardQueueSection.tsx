import { Clock3, Loader2 } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import type { KeyboardEvent } from "react";

import type { QueueJobSummary } from "../../../api/types";
import { CopyableAddress } from "../../../components/CopyableAddress";
import type { StatusBadgeVariant } from "../../../components/StatusBadge";
import { StatusBadge } from "../../../components/StatusBadge";
import { TokenImage } from "../../../components/TokenImage";
import { formatDuration } from "../../../utils/string";
import { useQueueStatus } from "../../queue/hooks/useQueueStatus";

/** Maps queue job lifecycle states to badge color variants and display labels. */
const STATUS_CONFIG: Record<QueueJobSummary["status"], { variant: StatusBadgeVariant; label: string }> = {
  waiting: { variant: "purple", label: "Queued" },
  active: { variant: "purple-active", label: "Verification In Progress" },
  completed: { variant: "success", label: "Analysis Complete" },
  failed: { variant: "danger", label: "Failed" },
};

const getJobsInDisplayOrder = (jobs: {
  active: QueueJobSummary[];
  waiting: QueueJobSummary[];
  completed: QueueJobSummary[];
}): QueueJobSummary[] => {
  return [...jobs.active, ...jobs.waiting, ...jobs.completed];
};

const QueueRow: React.FC<{ job: QueueJobSummary; onOpen: (address: string) => void }> = ({ job, onOpen }) => {
  const { variant, label: statusLabel } = STATUS_CONFIG[job.status];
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
      className="group cursor-pointer transition-colors focus-visible:ring-2 focus-visible:ring-white/35
        focus-visible:outline-none"
    >
      <td className="px-2.5 py-5 md:px-3">
        <div className="flex items-center gap-2.5 rounded-md p-1 transition-colors">
          <TokenImage src={job.tokenImage} symbol={job.tokenSymbol ?? "?"} size="sm" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-white group-hover:text-purple-200">
              {job.tokenSymbol ?? "TKN"}
            </p>
            <p className="truncate text-xs text-white/48">{job.tokenName ?? "Unknown token"}</p>
          </div>
        </div>
      </td>
      <td className="px-2.5 py-5 md:px-3">
        <CopyableAddress address={job.tokenAddress} className="text-xs text-white/70 hover:text-white/90" />
      </td>
      <td className="px-2.5 py-5 md:px-3">
        <div className="flex flex-col gap-1">
          <StatusBadge variant={variant} className="w-fit px-2.5 py-0.5 text-xs">
            {job.status === "active" && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            {statusLabel}
          </StatusBadge>
          {progress && (
            <span className="ml-1 text-xs text-white/55">
              {progress.completedClaims}/{progress.totalClaims} claims verified
            </span>
          )}
          {job.queuePosition && job.status === "waiting" && (
            <span className="text-xs text-white/45">Position #{job.queuePosition}</span>
          )}
        </div>
      </td>
      <td className="px-2.5 py-5 text-center text-xs text-white/62 md:px-3">
        {showEstimate ? (
          <span className="inline-flex items-center gap-2">{`~${formatDuration(job.estimatedTimeMs!)}`}</span>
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
  const { data } = useQueueStatus();

  const openReport = (address: string): void => {
    void navigate({ to: "/dashboard/$address", params: { address }, search: { force: false } });
  };

  /* Skip the loading state entirely — treat no-data-yet as empty.
     Jobs will pop in once the first fetch resolves. This avoids a
     "Loading..." → "No jobs" flicker when the queue is empty. */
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
          const { variant, label: statusLabel } = STATUS_CONFIG[job.status];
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
              className="cursor-pointer rounded-md border border-white/10 bg-[#111111] p-3 font-mono transition-colors
                hover:bg-white/1.5 focus-visible:ring-2 focus-visible:ring-white/35 focus-visible:outline-none"
            >
              <div className="mb-2 flex items-start justify-between gap-2">
                <div className="min-w-0 rounded-sm p-0.5">
                  <p className="truncate text-sm font-semibold text-white">{job.tokenSymbol ?? "TKN"}</p>
                  <p className="truncate text-xs text-white/48">{job.tokenName ?? "Unknown token"}</p>
                </div>

                <StatusBadge variant={variant} className="px-2 py-0.5 text-xs">
                  {job.status === "active" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                  {statusLabel}
                </StatusBadge>
              </div>

              <CopyableAddress address={job.tokenAddress} className="text-xs text-white/62 hover:text-white/80" />
              {progress && (
                <p className="mt-1 text-xs text-white/55">
                  {progress.completedClaims}/{progress.totalClaims} claims verified
                </p>
              )}
              {job.queuePosition && job.status === "waiting" && (
                <p className="mt-1 text-xs text-white/45">Position #{job.queuePosition}</p>
              )}
              {showEstimate && (
                <p className="mt-1 inline-flex items-center gap-2 text-xs text-white/55">
                  <Clock3 className="h-3 w-3 text-white/40" />
                  {`~${formatDuration(job.estimatedTimeMs!)}`}
                </p>
              )}
            </article>
          );
        })}
      </div>

      <div className="hidden overflow-x-auto md:block">
        {/* border-separate lets us apply border-radius to individual cells —
            border-collapse ignores border-radius entirely. border-spacing-0
            keeps cells flush so they look the same as border-collapse. */}
        <table className="w-full min-w-[680px] table-auto border-separate border-spacing-0">
          <thead>
            <tr className="text-left font-mono text-xs tracking-[0.18em] text-white/45 uppercase">
              <th scope="col" className="px-2.5 pb-2.5 font-medium md:px-3">
                Token
              </th>
              <th scope="col" className="px-2.5 pb-2.5 font-medium md:px-3">
                Contract Address
              </th>
              <th scope="col" className="px-2.5 pb-2.5 font-medium md:px-3">
                Status
              </th>
              <th scope="col" className="w-28 px-2.5 pb-2.5 text-center font-medium whitespace-nowrap md:px-3">
                Est. Time
              </th>
            </tr>
          </thead>

          {/* Rounded container border + background applied per-cell via arbitrary variants,
              since border-radius only works on <td> elements, not <tbody>/<tr>. */}
          <tbody
            className="font-mono [&_td]:bg-[#111111] [&>tr:first-child>td]:border-t
              [&>tr:first-child>td]:border-white/10 [&>tr:first-child>td:first-child]:rounded-tl-md
              [&>tr:first-child>td:last-child]:rounded-tr-md [&>tr:hover>td]:bg-white/2.5 [&>tr:last-child>td]:border-b
              [&>tr:last-child>td]:border-white/10 [&>tr:last-child>td:first-child]:rounded-bl-md
              [&>tr:last-child>td:last-child]:rounded-br-md [&>tr:not(:first-child)>td]:border-t
              [&>tr:not(:first-child)>td]:border-white/8 [&>tr>td:first-child]:border-l
              [&>tr>td:first-child]:border-white/10 [&>tr>td:last-child]:border-r [&>tr>td:last-child]:border-white/10"
          >
            {jobs.map((job) => (
              <QueueRow key={job.jobId} job={job} onOpen={openReport} />
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
};
