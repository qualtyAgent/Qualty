import { createFileRoute } from "@tanstack/react-router";

import { MonitorLivePage } from "../../pages/MonitorLivePage";

export const Route = createFileRoute("/monitor/")({
  component: MonitorLivePage,
});
