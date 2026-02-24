import { createFileRoute } from "@tanstack/react-router";

import { DashboardPage } from "../pages/DashboardPage";

/** Search params accepted by the `/dashboard` route. */
interface DashboardSearchParams {
  /** Pre-filled Solana token contract address from the landing page redirect. */
  address?: string;
  /** When true, bypasses cache on auto-start. */
  force?: boolean;
}

export const Route = createFileRoute("/dashboard")({
  component: DashboardPage,
  // Validate and type-narrow the raw URL search params into our typed interface.
  // Unknown keys are silently ignored; missing keys default to undefined.
  validateSearch: (search: Record<string, unknown>): DashboardSearchParams => ({
    address: typeof search.address === "string" ? search.address : undefined,
    force: search.force === "true" || search.force === true ? true : undefined,
  }),
});
