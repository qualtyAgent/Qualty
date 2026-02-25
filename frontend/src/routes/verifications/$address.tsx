import { createFileRoute } from "@tanstack/react-router";

import { VerificationDetailsPage } from "../../pages/VerificationDetailsPage";

export const Route = createFileRoute("/verifications/$address")({
  component: VerificationDetailsPage,
});
