import { QueueList } from "../features/queue/components/QueueList";
import { useQueueStatus } from "../features/queue/hooks/useQueueStatus";

/**
 * Queue page — live view of all verification jobs.
 *
 * Shows three sections (Active, Waiting, Recently Completed), each
 * rendered by {@link QueueList}. Polls the queue status endpoint
 * while there are live jobs, then stops automatically.
 */
export const QueuePage: React.FC = () => {
  const { data, isLoading } = useQueueStatus();

  // Total number of jobs across all sections — used to show the empty state.
  // Uses waitingCount (true total) instead of waiting.length (capped subset).
  const totalJobs = (data?.active.length ?? 0) + (data?.waitingCount ?? 0) + (data?.completed.length ?? 0);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 px-6 pt-28 pb-24">
      <div>
        <h1 className="mb-1 text-2xl font-medium text-white/90">Verification Queue</h1>
        <p className="text-sm text-white/50">Live view of browser verification jobs.</p>
      </div>

      {/* Loading spinner — first fetch only */}
      {isLoading && !data && (
        <div className="flex items-center justify-center py-24">
          <span className="h-2 w-2 animate-pulse rounded-full bg-purple-400" />
          <span className="ml-3 text-sm text-white/45">Loading queue...</span>
        </div>
      )}

      {/* Empty state — no jobs at all */}
      {data && totalJobs === 0 && (
        <div className="rounded-xl border border-white/6 py-20 text-center">
          <p className="text-sm text-white/40">No verification jobs in the queue.</p>
        </div>
      )}

      {/* Job sections — each auto-hides when its list is empty */}
      {data && (
        <>
          <QueueList title="Active" jobs={data.active} />
          <QueueList title="Waiting" jobs={data.waiting} totalCount={data.waitingCount} />
          <QueueList title="Recently Completed" jobs={data.completed} />
        </>
      )}
    </div>
  );
};
