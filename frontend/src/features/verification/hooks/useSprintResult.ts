import { useQuery } from "@tanstack/react-query";

import { fetchSprintStatus } from "../../../api";
import { queryKeys } from "../../../api/queryKeys";
import type { SprintResult, SprintStatusResponse } from "../../../api/types/sprinter";

/**
 * Polls `GET /api/v1/sprint/:address` for sprint status.
 *
 * Returns the cached SprintResult when available, and an `isInProgress`
 * flag when the backend reports an active crawl (Valkey lock). Polling
 * is off by default — pass `polling: true` to enable 3s intervals.
 */
export const useSprintResult = (
  address: string,
  polling: boolean,
): { data: SprintResult | null; isInProgress: boolean } => {
  const { data: response } = useQuery<SprintStatusResponse | null>({
    queryKey: queryKeys.sprintResult(address),
    queryFn: () => fetchSprintStatus(address),

    // Poll every 3s when enabled (e.g. waiting for an in-flight crawl to finish).
    // Stops automatically when disabled or when the component unmounts.
    refetchInterval: polling ? 3000 : false,

    // Don't refetch on window focus — the page controls when to poll
    refetchOnWindowFocus: false,
  });

  // Extract the result from the status response (only present when status === "completed")
  const data = response?.status === "completed" ? response.result : null;
  const isInProgress = response?.status === "in_progress";

  return { data, isInProgress };
};
