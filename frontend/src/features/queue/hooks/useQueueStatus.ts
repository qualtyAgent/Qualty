import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { fetchQueueStatus } from "../../../api";
import { queryKeys } from "../../../api/queryKeys";
import type { QueueStatusResponse } from "../../../api/types";

/** How often to poll the queue status endpoint. */
const POLL_INTERVAL_MS = 5_000;

/**
 * Polls `GET /api/v1/queue` to keep dashboard queue data up to date.
 *
 * Always refetches every {@link POLL_INTERVAL_MS}. This ensures newly queued
 * jobs from any user appear without requiring a page refresh, even when the
 * queue was previously empty.
 *
 * @param enabled - Set to `false` to pause polling entirely.
 */
export const useQueueStatus = (enabled: boolean = true): UseQueryResult<QueueStatusResponse> => {
  return useQuery<QueueStatusResponse>({
    queryKey: queryKeys.queueStatus(),
    queryFn: fetchQueueStatus,
    enabled,
    refetchInterval: POLL_INTERVAL_MS,
    refetchIntervalInBackground: true,
  });
};
