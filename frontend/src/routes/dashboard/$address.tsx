import { createFileRoute } from "@tanstack/react-router";

import { VerificationDetailsPage } from "../../pages/VerificationDetailsPage";

export const Route = createFileRoute("/dashboard/$address")({
  component: VerificationDetailsPage,
  // Parse `force` as a boolean so it serializes as `?force=true`
  // instead of JSON-encoded `?force=%22true%22`.
  validateSearch: (search: Record<string, unknown>) => ({
    force: search.force === "true" || search.force === true,
  }),
});
