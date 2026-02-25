import type { QueueJobSummary } from "../../../api/types";
import { QueueJobCard } from "./QueueJobCard";

interface QueueListProps {
  /** Section label shown above the list (e.g. "Active", "Waiting"). */
  title: string;
  /** Jobs to render in this section. */
  jobs: QueueJobSummary[];
  /**
   * True total count when the list is server-capped (e.g. waiting jobs).
   * When greater than `jobs.length`, a "and N more..." footer is shown.
   */
  totalCount?: number;
}

/**
 * A labeled section of queue jobs — renders a title and a vertical
 * list of {@link QueueJobCard} items. Hidden when the list is empty
 * (and totalCount is 0 or undefined) so the page stays clean.
 */
export const QueueList: React.FC<QueueListProps> = ({ title, jobs, totalCount }) => {
  const total = totalCount ?? jobs.length;
  if (total === 0) return null;

  // Number of jobs beyond the rendered list (server-side cap)
  const overflow = total - jobs.length;

  return (
    <section>
      <h2 className="mb-3 text-xs font-medium tracking-widest text-white/40 uppercase">{title}</h2>
      <div className="space-y-2">
        {jobs.map((job) => (
          <QueueJobCard key={job.jobId} job={job} />
        ))}
        {overflow > 0 && <p className="py-3 text-center text-xs text-white/30">and {overflow} more waiting...</p>}
      </div>
    </section>
  );
};
