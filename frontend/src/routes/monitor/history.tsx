import { createFileRoute } from "@tanstack/react-router";

import { MonitorHistoryPage } from "../../pages/MonitorHistoryPage";

const validateSearch = (search: Record<string, unknown>) => {
  const sortBy = (["detectedAt", "updatedAt"].includes(search.sortBy as string) ? search.sortBy : undefined) as
    | "detectedAt"
    | "updatedAt"
    | undefined;

  return {
    page: (() => {
      const n = Number(search.page);
      return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
    })(),
    search: typeof search.search === "string" ? search.search : undefined,
    filter: (["complete", "failed", "all"].includes(search.filter as string) ? search.filter : undefined) as
      | "complete"
      | "failed"
      | "all"
      | undefined,
    includeNoClaims:
      search.filter === "complete" ? search.includeNoClaims === true || search.includeNoClaims === "true" : undefined,
    sortBy,
    sortOrder: (sortBy && ["asc", "desc"].includes(search.sortOrder as string) ? search.sortOrder : undefined) as
      | "asc"
      | "desc"
      | undefined,
  };
};

export const Route = createFileRoute("/monitor/history")({
  component: MonitorHistoryPage,
  validateSearch,
});
