import { createFileRoute } from "@tanstack/react-router";

import { QuickScanPage } from "../../../pages/QuickScanPage";

export const Route = createFileRoute("/dashboard/quick-scan/$address")({
  component: QuickScanPage,
  // Parse `force` as a boolean so it serializes as `?force=true`
  // instead of JSON-encoded `?force=%22true%22`.
  validateSearch: (search: Record<string, unknown>) => ({
    force: search.force === "true" || search.force === true,
  }),
});
