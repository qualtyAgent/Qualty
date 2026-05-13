import type { MonitoredTokenStatus } from "./types";

export type HistoryFilter = "complete" | "failed" | "all";

/** Maps a user-facing history filter to the backend status values it represents. */
export const resolveHistoryStatuses = (
  filter: HistoryFilter | undefined,
  includeNoClaims: boolean,
): MonitoredTokenStatus[] => {
  switch (filter) {
    case "complete":
      return includeNoClaims ? ["verification_complete", "no_claims"] : ["verification_complete"];
    case "failed":
      return ["failed", "trigger_failed", "service_error"];
    case "all":
    default:
      return ["verification_complete", "no_claims", "failed", "trigger_failed", "service_error"];
  }
};
