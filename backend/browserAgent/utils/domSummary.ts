// ============================================
// utils/domSummary.ts — Aria snapshot with ref-based element targeting
// ============================================
// Captures the page's accessibility tree using Playwright's ariaSnapshot() API,
// then annotates interactive elements with ref IDs (e.g., [ref=@e1]).
//
// The ref system works like Vercel's agent-browser: each interactive element
// (button, link, textbox, etc.) gets a short ref ID that the Investigator
// can use in tool calls: click(ref: "@e3") instead of click(role: "button", text: "Connect Wallet").
//
// Three output formats:
// 1. full — Annotated YAML with [ref=@eN] markers. Sent on first visit or content change.
// 2. compactJSON — [{ref:"@e1", role:"link", name:"Widgets"}, ...]. Sent on repeat visits.
// 3. refs — Map<string, RefEntry> for resolving refs in click/typeText tool calls.
//
// A hash of the interactive elements enables SPA change detection:
// if the hash changes between steps (even on the same URL), the investigator
// gets a fresh full snapshot instead of just the compact JSON.

// Playwright Page type for the parameter
import { Page } from "playwright";

// Config for the max snapshot character length and interactive role set
import { MAX_ARIA_SNAPSHOT_CHARS, INTERACTIVE_ROLES } from "../config";

// Types for the return value
import { SnapshotResult, RefEntry } from "../types";

// ============================================
// Simple string hash — deterministic, fast, no crypto dependency
// ============================================
// Produces a short hex string from input text. Used to detect when the
// set of interactive elements changes between steps (SPA tab switch,
// modal opened, filter applied, etc.).
function simpleHash(input: string): string {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    // Standard djb2-style hash: shift left 5 + add char code
    const char = input.charCodeAt(i);
    hash = ((hash << 5) - hash + char) | 0; // | 0 forces 32-bit integer
  }
  // Convert to hex, handle negative values with >>> 0 (unsigned shift)
  return (hash >>> 0).toString(16).padStart(8, "0");
}

// ============================================
// extractDOM — Main export, called by investigator.ts, orchestrator.ts
// ============================================
// Returns a SnapshotResult with:
//   - full: annotated YAML string with [ref=@eN] markers on interactive elements
//   - compactJSON: array of {ref, role, name} objects for lean context
//   - refs: Map<string, RefEntry> for resolving refs in tool calls
//   - hash: hex string for detecting SPA content changes
//
// The full snapshot looks like:
//   Page: Uniswap Interface
//   URL: https://app.uniswap.org/swap
//
//   - navigation "Main":
//     - link "Swap" [ref=@e1]
//     - link "Pool" [ref=@e2]
//   - heading "Swap" [level=1]
//   - button "Connect Wallet" [ref=@e3]
//   - textbox "Search tokens" [ref=@e4]
//
// Non-interactive elements (headings, paragraphs, images) keep their original
// format — only interactive roles get ref annotations.
export async function extractDOM(page: Page): Promise<SnapshotResult> {
  // --- 1. Get page title and URL (not included in ariaSnapshot) ---
  const title = await page.title();
  const url = page.url();

  // --- 2. Capture the aria snapshot from the <body> element ---
  // page.locator('body') targets the entire page body.
  // .ariaSnapshot() returns a YAML string of the accessibility tree.
  // We set a 5-second timeout in case the page is still loading elements.
  let rawSnapshot: string;
  try {
    rawSnapshot = await page.locator("body").ariaSnapshot({ timeout: 5000 });
  } catch {
    // Fallback: if ariaSnapshot fails, return empty result.
    // This can happen on pages that crash, have no body, or block access.
    return {
      full: `Page: ${title}\nURL: ${url}\n\n[aria snapshot unavailable]`,
      compactJSON: [],
      refs: new Map(),
      hash: "00000000",
    };
  }

  // --- 3. Scan lines and annotate interactive elements with refs ---
  // Playwright's ariaSnapshot YAML has consistent line patterns like:
  //   - button "Connect Wallet"
  //   - link "Docs"
  //   - textbox "Search tokens"
  //   - heading "Swap" [level=1]
  //
  // We use a regex to extract the role and name from each line.
  // For interactive roles, we assign a ref ID and track nth for disambiguation.

  // Regex to find role "name" patterns in aria YAML lines.
  // Captures: (role) and (name) from patterns like:  - button "Connect Wallet"
  // The role is an unquoted word, the name is in double quotes.
  // This also matches nested lines like:  - list "Nav": \n  - link "Home"
  const roleNameRegex = /- (\w+) "([^"]*)"/;

  // Counter for ref IDs — increments for each interactive element found
  let refCounter = 0;

  // Track how many times each role:name combo appears for nth disambiguation.
  // e.g., if there are 14 "Copy URL" buttons, they get nth=0, nth=1, ..., nth=13.
  const roleNameCounts = new Map<string, number>();

  // The ref lookup map — used by click/typeText to resolve @eN to a locator
  const refs = new Map<string, RefEntry>();

  // Compact JSON array — lightweight element list for lean context steps
  const compactJSON: { ref: string; role: string; name: string }[] = [];

  // Process each line of the YAML snapshot
  const lines = rawSnapshot.split("\n");
  const annotatedLines: string[] = [];

  for (const line of lines) {
    const match = line.match(roleNameRegex);

    if (match) {
      const role = match[1]; // e.g., "button", "link", "heading"
      const name = match[2]; // e.g., "Connect Wallet", "Docs"

      // Only annotate interactive roles with refs
      if (INTERACTIVE_ROLES.has(role)) {
        // Track nth for duplicate role+name disambiguation
        const key = `${role}:${name}`;
        const nth = roleNameCounts.get(key) || 0;
        roleNameCounts.set(key, nth + 1);

        // Assign ref ID
        const ref = `@e${refCounter}`;
        refCounter++;

        // Store in the lookup map for tool resolution
        refs.set(ref, { role, name, nth });

        // Add to compact JSON for lean context
        compactJSON.push({ ref, role, name });

        // Annotate the YAML line: append [ref=@eN] before any trailing content
        // e.g., '  - button "Swap"' → '  - button "Swap" [ref=@e1]'
        annotatedLines.push(`${line} [ref=${ref}]`);
        continue;
      }
    }

    // Non-interactive or non-matching line — keep as-is
    annotatedLines.push(line);
  }

  // --- 4. Build the full annotated snapshot ---
  let fullSnapshot = annotatedLines.join("\n");

  // Truncate if too long (same logic as before, preserving line boundaries)
  if (fullSnapshot.length > MAX_ARIA_SNAPSHOT_CHARS) {
    const truncated = fullSnapshot.slice(0, MAX_ARIA_SNAPSHOT_CHARS);
    const lastNewline = truncated.lastIndexOf("\n");
    fullSnapshot =
      (lastNewline > 0 ? truncated.slice(0, lastNewline) : truncated) +
      "\n[... truncated — page has more elements below]";
  }

  // Prepend page title and URL header
  const full = `Page: ${title}\nURL: ${url}\n\n${fullSnapshot}`;

  // --- 5. Compute content hash for SPA change detection ---
  // Hash the compact JSON string — if interactive elements change (even on
  // the same URL), the hash will differ and trigger a fresh full snapshot.
  const hashInput = JSON.stringify(compactJSON);
  const hash = simpleHash(hashInput);

  return { full, compactJSON, refs, hash };
}
