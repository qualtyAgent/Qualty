import { type UseQueryResult, useQuery } from "@tanstack/react-query";

import { fetchQueueStatus } from "../../../api";
import { queryKeys } from "../../../api/queryKeys";
import type { QueueStatusResponse } from "../../../api/types";

/** How often to poll the queue status endpoint. */
const POLL_INTERVAL_MS = 5_000;

/**
 * Polls `GET /api/v1/queue` to keep the dashboard queue section up to date.
 *
 * Refetches every {@link POLL_INTERVAL_MS} while there are active or
 * waiting jobs. Stops polling when all jobs are completed (nothing to update).
 *
 * @param enabled - Set to `false` to pause polling entirely.
 */
export const useQueueStatus = (enabled: boolean = true): UseQueryResult<QueueStatusResponse> => {
  return useQuery<QueueStatusResponse>({
    queryKey: queryKeys.queueStatus(),
    queryFn: fetchQueueStatus,
    enabled,

    // Poll while jobs are still in flight. Once nothing is active or waiting,
    // the data is static — no reason to keep hitting the API.
    refetchInterval: (query) => {
      const data = query.state.data;
      if (!data) return POLL_INTERVAL_MS;

      const hasLiveJobs = data.active.length > 0 || data.waiting.length > 0;
      return hasLiveJobs ? POLL_INTERVAL_MS : false;
    },
  });
};
