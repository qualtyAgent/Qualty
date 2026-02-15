// ============================================
// tools/click.ts — Click element by ref, role+name, or visible text
// ============================================
// Supports three modes (tried in order):
// 1. Ref-based (preferred): click({ ref: "@e3" })
//    Resolves the ref from the snapshot's refMap, uses getByRole().nth() for precision.
// 2. Role-based: click({ role: "button", text: "Connect Wallet" })
//    Uses page.getByRole() — maps directly from aria snapshot output.
// 3. Text-based (fallback): click({ text: "Swap Now" })
//    Uses page.getByText() — partial matching, broadest approach.
//
// STALE REF RECOVERY (FIX 2):
// If the provided ref is not in the current refMap, we automatically call
// extractDOM() to get a fresh snapshot and retry the ref lookup once.
// This handles SPA transitions where the page content changed but the
// investigator still references old refs. The fresh snapshot is returned
// as updatedSnapshot so the investigator loop can update its state.

import { Page } from "playwright";

// RefEntry type for resolving @eN refs to Playwright locators
// SnapshotResult returned when a stale-ref refresh happens
import { RefEntry, SnapshotResult } from "../types";

// extractDOM for stale-ref auto-recovery — takes a fresh aria snapshot
import { extractDOM } from "../utils/domSummary";

// VerifyLogger for logging stale-ref recovery events
import { VerifyLogger } from "../logger";

// Click result type — extends the base tool result with optional updatedSnapshot.
// When a stale ref triggers a snapshot refresh, updatedSnapshot is set so the
// investigator loop can update currentSnapshot/hash/url accordingly.
export interface ClickResult {
  text: string;
  guidanceRequested: boolean;
  updatedSnapshot?: SnapshotResult; // Set when stale-ref recovery triggered a refresh
}

// Execute the "click" tool — click an element by ref, role+name, or visible text.
// toolInput.ref (optional, preferred): Ref ID from the snapshot (e.g., "@e3").
// toolInput.text (required): The accessible name or visible text of the element.
// toolInput.role (optional): The ARIA role from the snapshot (button, link, tab, etc.).
// refMap: The current ref-to-RefEntry lookup map from the latest snapshot.
// vlog: Logger for stale-ref recovery events.
export async function executeClick(
  page: Page,
  toolInput: Record<string, unknown>,
  refMap: Map<string, RefEntry>,
  vlog: VerifyLogger,
): Promise<ClickResult> {
  const ref = toolInput.ref as string | undefined;
  const text = toolInput.text as string | undefined;
  const role = toolInput.role as string | undefined;

  // Track whether we refreshed the snapshot (for returning updatedSnapshot)
  let updatedSnapshot: SnapshotResult | undefined;

  // The refMap we'll actually use for resolution — may get replaced by a fresh one
  let activeRefMap = refMap;

  // --- Stale ref recovery ---
  // If the LLM provided a ref but it's not in the current refMap, the snapshot
  // is stale (page changed via SPA navigation, modal, etc.). Automatically
  // take a fresh snapshot and retry the ref lookup once before falling through.
  if (ref && !refMap.has(ref)) {
    vlog.log(`  [click] REF_STALE_REFRESH ref=${ref} — not in current refMap, taking fresh snapshot`);
    try {
      const freshSnapshot = await extractDOM(page);
      updatedSnapshot = freshSnapshot;
      activeRefMap = freshSnapshot.refs;
      vlog.log(
        `  [click] Fresh snapshot: ${freshSnapshot.refs.size} refs, hash=${freshSnapshot.hash}`,
      );
    } catch (err: any) {
      vlog.log(`  [click] REF_STALE_REFRESH failed: ${err.message}`);
    }
  }

  // --- Strategy 1: Ref-based click (when the LLM provides a ref from the snapshot) ---
  // Refs like "@e3" map to a RefEntry with {role, name, nth}.
  // We resolve it using getByRole(role, { name }).nth(nth) for exact element targeting.
  // The nth index handles duplicate role+name combos (e.g., 14 "Copy URL" buttons).
  if (ref && activeRefMap.has(ref)) {
    const entry = activeRefMap.get(ref)!;
    try {
      const locator = page.getByRole(entry.role as any, { name: entry.name, exact: false }).nth(entry.nth);
      await locator.click({ timeout: 3000 });
      // Wait for the page to settle after clicking (navigation, SPA routing, etc.)
      await page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
      // Extra short wait for dynamic content that loads after DOM is ready
      await page.waitForTimeout(300);
      return {
        text: `Clicked ${ref} → ${entry.role} "${entry.name}" (nth=${entry.nth}). Page updated. Current URL: ${page.url()}`,
        guidanceRequested: false,
        updatedSnapshot,
      };
    } catch {
      // Ref-based click failed — the element may have disappeared or the page changed.
      // Fall through to role-based and text-based approaches below.
    }
  }

  // --- Strategy 2: Role-based click (when the LLM provides a role) ---
  // page.getByRole() targets elements by their ARIA role and accessible name.
  // This is the second-best method because it matches the aria snapshot format.
  if (role && text) {
    try {
      const locator = page.getByRole(role as any, { name: text, exact: false }).first();
      await locator.click({ timeout: 3000 });
      await page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(300);
      return {
        text: `Clicked ${role} "${text}". Page updated. Current URL: ${page.url()}`,
        guidanceRequested: false,
        updatedSnapshot,
      };
    } catch {
      // Role-based click failed — fall through to text-based approach below.
    }
  }

  // --- Strategy 3: Text-based click (fallback, broadest matching) ---
  // page.getByText() uses partial matching — "Swap" matches "Swap Now".
  // This is the fallback when no ref or role is provided, or both failed.
  if (text) {
    try {
      const locator = page.getByText(text, { exact: false }).first();
      await locator.click({ timeout: 3000 });
      await page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(300);
      return {
        text: `Clicked "${text}". Page updated. Current URL: ${page.url()}`,
        guidanceRequested: false,
        updatedSnapshot,
      };
    } catch {
      // All strategies failed
    }
  }

  // Build a descriptive error message showing what was tried
  const tried = [ref && `ref ${ref}`, role && `role: ${role}`, text && `text: "${text}"`].filter(Boolean).join(", ");
  return {
    text: `Could not find or click element (tried: ${tried || "no valid input"}).`,
    guidanceRequested: false,
    updatedSnapshot,
  };
}
