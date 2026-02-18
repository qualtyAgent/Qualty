import { createFileRoute } from "@tanstack/react-router";

import { isComingSoonMode } from "../constants/site";
import { ComingSoonPage } from "../pages/ComingSoonPage";
import { ScanPage } from "../pages/ScanPage";

export const Route = createFileRoute("/")({
  component: isComingSoonMode ? ComingSoonPage : ScanPage,
});
