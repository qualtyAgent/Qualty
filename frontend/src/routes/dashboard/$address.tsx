import { createFileRoute } from "@tanstack/react-router";

import { VerifyAddressPage } from "../../pages/VerifyAddressPage";

export const Route = createFileRoute("/dashboard/$address")({
  component: VerifyAddressPage,
  // Parse `force` as a boolean so it serializes as `?force=true`
  // instead of JSON-encoded `?force=%22true%22`.
  validateSearch: (search: Record<string, unknown>) => ({
    force: search.force === "true" || search.force === true,
  }),
});
