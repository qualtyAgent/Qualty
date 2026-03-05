import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { fetchVerificationStatus } from "../../../api";
import { queryKeys } from "../../../api/queryKeys";
import type { VerificationStatusResponse } from "../../../api/types";

/** How often to poll the status endpoint. */
const POLL_INTERVAL_MS = 5_000;

/**
 * Polls `GET /api/v1/verifications/:address/status` to track
 * the verification lifecycle on the `/verify/:address` page.
 *
 * Polls every {@link POLL_INTERVAL_MS} while the status is `processing`
 * or `queued`. Stops when the status reaches `completed` or `not_found`
 * (terminal states — the page takes over from there).
 *
 * @param address - Solana token contract address.
 * @param enabled - Set to `false` to pause polling (e.g. while SSE is running).
 */
export const useVerificationStatus = (
  address: string,
  enabled: boolean = true,
): UseQueryResult<VerificationStatusResponse> => {
  return useQuery<VerificationStatusResponse>({
    queryKey: queryKeys.verificationStatus(address),
    queryFn: () => fetchVerificationStatus(address),
    enabled,

    // Poll while status is transient (processing/queued).
    // Once completed or not_found, stop — the page handles those.
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (status === "processing" || status === "queued") return POLL_INTERVAL_MS;
      return false;
    },
  });
};
