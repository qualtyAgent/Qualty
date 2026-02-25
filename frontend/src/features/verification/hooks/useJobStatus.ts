import { type UseQueryResult, useQuery } from "@tanstack/react-query";

import { fetchJobStatus } from "../../../api";
import { queryKeys } from "../../../api/queryKeys";
import type { QueueJobSummary } from "../../../api/types";

/** How often to poll job progress. */
const POLL_INTERVAL_MS = 5_000;

/**
 * Polls `GET /api/v1/queue/jobs/:jobId` to track a single
 * BullMQ verification job's progress.
 *
 * Polls every {@link POLL_INTERVAL_MS} while the job is `waiting`
 * or `active`. Stops when it reaches `completed` or `failed`.
 *
 * @param jobId - BullMQ job ID (null to disable polling).
 */
export const useJobStatus = (jobId: string | null): UseQueryResult<QueueJobSummary> => {
  return useQuery<QueueJobSummary>({
    queryKey: queryKeys.jobStatus(jobId ?? ""),
    queryFn: () => fetchJobStatus(jobId!),

    // Only poll when we have a job ID
    enabled: Boolean(jobId),

    // Poll while the job is still running
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (status === "completed" || status === "failed") return false;
      return POLL_INTERVAL_MS;
    },
  });
};
