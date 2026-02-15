// ============================================
// utils/domSummary.ts — Aria snapshot-based DOM extraction for AI context
// ============================================
// Captures the page's accessibility tree using Playwright's ariaSnapshot() API.
// This gives the LLM a structured YAML representation of every visible,
// accessible element on the page — buttons, links, headings, inputs, etc.
//
// The YAML format maps directly to Playwright's getByRole() locator, so
// the LLM can read "- button 'Connect Wallet'" and then call:
//   click(role: "button", text: "Connect Wallet")
//
// We prepend the page title and URL (which ariaSnapshot doesn't include)
// and truncate the YAML to avoid token explosion on large pages.
//
// Old approach (replaced): manual CSS selectors extracted 5 categories
// (nav items, headings, buttons, links, inputs) as flat text.
// New approach: one ariaSnapshot() call captures ALL accessible elements
// with their semantic roles and parent-child hierarchy.

// Playwright Page type for the parameter
import { Page } from "playwright";

// Config for the max snapshot character length
import { MAX_ARIA_SNAPSHOT_CHARS } from "../config";

// ============================================
// extractDOM — Main export, called by investigator.ts, orchestrator.ts, agents.ts
// ============================================
// Returns a string like:
//   Page: Uniswap Interface
//   URL: https://app.uniswap.org/swap
//
//   - navigation "Main":
//     - link "Swap"
//     - link "Pool"
//   - heading "Swap" [level=1]
//   - button "Connect Wallet"
//   - textbox "Search tokens"
//
// The aria snapshot is a YAML-formatted accessibility tree. Each line
// shows: "- role 'name'" with indentation representing parent/child nesting.
// Roles include: link, button, heading, textbox, navigation, list, img, etc.
export async function extractDOM(page: Page): Promise<string> {
  // --- 1. Get page title and URL (not included in ariaSnapshot) ---
  // page.title() returns the <title> tag content.
  // page.url() returns the current URL after any redirects.
  const title = await page.title();
  const url = page.url();

  // --- 2. Capture the aria snapshot from the <body> element ---
  // page.locator('body') targets the entire page body.
  // .ariaSnapshot() returns a YAML string of the accessibility tree.
  // We set a 5-second timeout in case the page is still loading elements.
  // If this fails (e.g., page crashed, no body, or access blocked), we
  // fall back to a minimal string so the investigation can still proceed.
  let snapshot: string;
  try {
    snapshot = await page.locator("body").ariaSnapshot({ timeout: 5000 });
  } catch {
    // Fallback: if ariaSnapshot fails, return just the title and URL.
    // This can happen on pages that crash, have no body, or block access.
    return `Page: ${title}\nURL: ${url}\n\n[aria snapshot unavailable]`;
  }

  // --- 3. Truncate if the snapshot is too long ---
  // Large pages (DeFi dashboards, token lists with hundreds of rows) can
  // produce 20KB+ snapshots. We cap it to MAX_ARIA_SNAPSHOT_CHARS to keep
  // the LLM context window manageable and prevent token explosion.
  // When truncated, we add a marker so the LLM knows it's seeing partial data
  // and can use scroll_down or read_page_text to see more.
  if (snapshot.length > MAX_ARIA_SNAPSHOT_CHARS) {
    // Cut at the character limit, then trim back to the last complete line.
    // This avoids sending a half-written YAML line to the LLM, which would
    // be confusing (e.g., "- butt" instead of "- button 'Submit'").
    const truncated = snapshot.slice(0, MAX_ARIA_SNAPSHOT_CHARS);
    const lastNewline = truncated.lastIndexOf("\n");
    snapshot =
      (lastNewline > 0 ? truncated.slice(0, lastNewline) : truncated) +
      "\n[... truncated — page has more elements below]";
  }

  // --- 4. Combine title + URL + snapshot into the final string ---
  // The "Page:" and "URL:" header lines match the old format so existing
  // prompts and logs can still parse them for context.
  return `Page: ${title}\nURL: ${url}\n\n${snapshot}`;
}
