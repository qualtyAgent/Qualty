import { createFileRoute } from "@tanstack/react-router";

import { isComingSoonMode } from "../constants/site";
import { ComingSoonPage } from "../pages/ComingSoonPage";
import { VerificationPage } from "../pages/VerificationPage";

export const Route = createFileRoute("/")({
  component: isComingSoonMode ? ComingSoonPage : VerificationPage,
});
