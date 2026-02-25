import { createFileRoute } from "@tanstack/react-router";

import { VerificationsPage } from "../../pages/VerificationsPage";

export const Route = createFileRoute("/verifications/")({
  component: VerificationsPage,
});
