import { createFileRoute } from "@tanstack/react-router";

import { isComingSoonMode } from "../constants/site";
import { ComingSoonPage } from "../pages/ComingSoonPage";
import { LandingPage } from "../pages/LandingPage";

export const Route = createFileRoute("/")({
  component: isComingSoonMode ? ComingSoonPage : LandingPage,
});
