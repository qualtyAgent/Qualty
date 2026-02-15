// ============================================
// tools/snapshotInteractive.ts — Request a fresh full aria snapshot
// ============================================
// Safety valve for the Investigator when it suspects the page content
// changed (SPA tab switch, modal opened, filter applied) but the URL
// didn't change. The Investigator calls this tool explicitly to get
// a fresh full snapshot with updated ref IDs.
//
// In most cases, the investigator loop auto-attaches compact refs each
// step. This tool is for edge cases where the agent needs the full
// annotated YAML tree to understand what changed.

// Playwright Page type
import { Page } from "playwright";

// extractDOM returns the full SnapshotResult with refs, compact JSON, etc.
import { extractDOM } from "../utils/domSummary";

// SnapshotResult type for the return value
import { SnapshotResult } from "../types";

// Execute the "snapshot_interactive" tool — take a fresh aria snapshot.
// Returns the full annotated YAML + an updatedSnapshot that the
// investigator loop uses to refresh its ref map and content hash.
export async function executeSnapshotInteractive(
  page: Page,
): Promise<{ text: string; guidanceRequested: boolean; updatedSnapshot: SnapshotResult }> {
  // Take a fresh snapshot of the current page
  const snapshot = await extractDOM(page);

  // Return the full annotated snapshot as the tool result text.
  // The investigator loop will also pick up the updatedSnapshot to
  // refresh its currentRefs and lastSnapshotHash for change detection.
  return {
    text: `Fresh snapshot taken (${snapshot.refs.size} interactive elements, hash=${snapshot.hash}).\n\n${snapshot.full}`,
    guidanceRequested: false,
    updatedSnapshot: snapshot,
  };
}
