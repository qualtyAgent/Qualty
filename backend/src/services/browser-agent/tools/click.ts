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

import { Page } from 'playwright';

import { VLog } from '../logger';
import { RefEntry, SnapshotResult } from '../types';
import { extractDOM } from '../utils/domSummary';

// Click result type — extends the base tool result with optional updatedSnapshot.
// When a stale ref triggers a snapshot refresh, updatedSnapshot is set so the
// investigator loop can update currentSnapshot/hash/url accordingly.
export interface ClickResult {
  text: string;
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
  vlog: VLog,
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
      vlog.log(`  [click] Fresh snapshot: ${freshSnapshot.refs.size} refs, hash=${freshSnapshot.hash}`);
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
    const locator = page.getByRole(entry.role as any, { name: entry.name, exact: false }).nth(entry.nth);

    // First attempt — try clicking the element directly.
    try {
      await locator.click({ timeout: 3000 });
      await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(300);
      return {
        text: `\
Clicked ${ref} → ${entry.role} "${entry.name}" (nth=${entry.nth}). Page updated. Current URL: ${page.url()}`,
        updatedSnapshot,
      };
    } catch {
      // Click failed — the element may be obscured by a dropdown, modal, or overlay.
      // Before giving up, try dismissing any overlay and retry once.
    }

    // --- Overlay dismiss + retry ---
    // Some sites open dropdowns/popovers asynchronously (e.g. wallet auth callbacks)
    // that obscure page elements. Playwright's click() refuses to click through
    // overlays (it does a hit test), so no click event fires and the overlay's
    // "click outside to close" handler never triggers. We dismiss manually with
    // Escape + a raw mouse click at (1,1), then retry the original click once.
    try {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
      // Click the center of the viewport to trigger "click outside" handlers.
      // (1,1) hits the navbar on most sites — dropdowns only close when the
      // main body receives a click, so we target the viewport center instead.
      const viewport = page.viewportSize() ?? { width: 1280, height: 720 };
      await page.mouse.click(viewport.width / 2, viewport.height / 2);
      await page.waitForTimeout(200);
      await locator.click({ timeout: 3000 });
      await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(300);
      vlog.log(`  [click] ref ${ref} succeeded after overlay dismiss`);
      return {
        text: `\
Clicked ${ref} → ${entry.role} "${entry.name}" (nth=${entry.nth}). Page updated. Current URL: ${page.url()}`,
        updatedSnapshot,
      };
    } catch {
      // Retry also failed — the element is genuinely unclickable (disabled, detached, etc.).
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
      await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(300);
      return {
        text: `Clicked ${role} "${text}". Page updated. Current URL: ${page.url()}`,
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
      await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(300);
      return {
        text: `Clicked "${text}". Page updated. Current URL: ${page.url()}`,
        updatedSnapshot,
      };
    } catch {
      // All strategies failed
    }
  }

  // --- Enhanced failure for present-but-unclickable elements ---
  // If the ref resolved in the refMap but all click strategies failed, the element
  // is in the DOM but can't be interacted with — likely obscured by an overlay,
  // disabled via CSS, or gated behind a prerequisite interaction (e.g., selecting
  // a scan mode before "Start Attack" becomes clickable). Tell the LLM not to retry
  // and suggest nearby interactive elements as potential prerequisites.
  if (ref && activeRefMap.has(ref)) {
    const entry = activeRefMap.get(ref)!;
    const refIndex = parseInt(ref.slice(2), 10);

    // Collect nearby interactive elements — preceding refs in the refMap tend to be
    // spatially close on the page (siblings, option buttons, required selectors).
    const PREREQUISITE_ROLES = new Set(['button', 'link', 'radio', 'checkbox', 'tab', 'menuitem', 'option', 'switch']);
    const nearby: string[] = [];
    for (let i = refIndex - 1; i >= Math.max(0, refIndex - 5) && nearby.length < 3; i--) {
      const neighbor = activeRefMap.get(`@e${i}`);
      if (neighbor && PREREQUISITE_ROLES.has(neighbor.role)) {
        nearby.push(`@e${i} ${neighbor.role} "${neighbor.name}"`);
      }
    }

    let msg = `\
Element ${ref} (${entry.role} "${entry.name}") is in the DOM but could not be clicked — \
it may be obscured or require a prerequisite interaction. \
Do NOT retry clicking this element.`;
    if (nearby.length > 0) {
      msg += `\nNearby interactive elements that may need activation first:\n${nearby.map((n) => `  ${n}`).join('\n')}`;
    }

    return { text: msg, updatedSnapshot };
  }

  // Generic failure — element not found in the DOM at all
  const tried = [ref && `ref ${ref}`, role && `role: ${role}`, text && `text: "${text}"`].filter(Boolean).join(', ');
  return {
    text: `Could not find or click element (tried: ${tried || 'no valid input'}).`,
    updatedSnapshot,
  };
}
