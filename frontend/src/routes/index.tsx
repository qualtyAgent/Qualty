import { createFileRoute } from "@tanstack/react-router";

import { isComingSoonMode } from "../constants/site";
import { ComingSoonPage } from "../pages/ComingSoonPage";
import { HomePage } from "../pages/HomePage";

export const Route = createFileRoute("/")({
  component: isComingSoonMode ? ComingSoonPage : HomePage,
});
