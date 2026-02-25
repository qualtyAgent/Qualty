import type { QueueJobSummary } from "../../../api/types";
import { QueueJobCard } from "./QueueJobCard";

interface QueueListProps {
  /** Section label shown above the list (e.g. "Active", "Waiting"). */
  title: string;
  /** Jobs to render in this section. */
  jobs: QueueJobSummary[];
}

/**
 * A labeled section of queue jobs — renders a title and a vertical
 * list of {@link QueueJobCard} items. Hidden when the list is empty
 * so the page stays clean.
 */
export const QueueList: React.FC<QueueListProps> = ({ title, jobs }) => {
  if (jobs.length === 0) return null;

  return (
    <section>
      <h2 className="mb-3 text-xs font-medium tracking-widest text-white/40 uppercase">{title}</h2>
      <div className="space-y-2">
        {jobs.map((job) => (
          <QueueJobCard key={job.jobId} job={job} />
        ))}
      </div>
    </section>
  );
};
