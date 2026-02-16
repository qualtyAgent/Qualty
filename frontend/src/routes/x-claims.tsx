import { createFileRoute } from "@tanstack/react-router";

import { XClaimsPage } from "../pages/XClaimsPage";

export const Route = createFileRoute("/x-claims")({
  component: XClaimsPage,
});
