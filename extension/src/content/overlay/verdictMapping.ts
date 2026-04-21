import type { ClaimVerdictStatus } from "../../shared/types";

/**
 * Visual mapping between claim verdict statuses and the overlay's pill variants.
 * Kept separate from `StatusBadge.tsx` so that file only exports components
 * (required for React Fast Refresh and the `react-refresh/only-export-components`
 * lint rule).
 */

export type StatusBadgeVariant = "verified" | "larp" | "broken" | "muted" | "pending";

export const verdictVariant = (status: ClaimVerdictStatus): StatusBadgeVariant => {
  if (status === "verified") return "verified";
  if (status === "larp") return "larp";
  if (status === "broken") return "broken";
  if (status === "pending") return "pending";
  return "muted";
};

export const verdictLabel = (status: ClaimVerdictStatus): string => {
  if (status === "verified") return "VERIFIED";
  if (status === "larp") return "LARP";
  if (status === "broken") return "BROKEN";
  if (status === "pending") return "PENDING";
  if (status === "untestable") return "UNTESTABLE";
  if (status === "site_not_functioning") return "SITE DOWN";
  return "INCONCLUSIVE";
};
