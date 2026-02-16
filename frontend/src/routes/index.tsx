import { createFileRoute } from "@tanstack/react-router";

import { BrowserAgentPage } from "../pages/BrowserAgentPage";

export const Route = createFileRoute("/")({
  component: BrowserAgentPage,
});
