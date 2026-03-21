// ============================================
// tools/click.ts — Click element by ref, role+name, or visible text
// ============================================
// Supports four strategies tried in order (first success returns immediately):
// 1. Playwright native click — respects actionability (visible, stable, not obscured)
// 2. Overlay dismiss + retry — Escape + center-click to close modals, then retry native click
// 3. JS dispatchEvent — bypasses Playwright's stability/hit-test checks for elements
//    behind carousel overlays, transparent layers, or animating containers
// 4. Role-based / text-based fallback — broader matching when ref resolution fails
//
// The JS fallback (strategy 3) is skipped for disabled elements — those are genuine
// failures that should be reported to the agent, not worked around.
//
// STALE REF RECOVERY:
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

  // --- Strategy 1+2+3: Ref-based click with full fallback waterfall ---
  // All three Playwright strategies (native → overlay dismiss → JS dispatch) are
  // bundled into a single ref resolution path. The agent gets success or a definitive
  // failure on the first click() call — no wasted steps retrying obscured elements.
  if (ref && activeRefMap.has(ref)) {
    const entry = activeRefMap.get(ref)!;
    const locator = page.getByRole(entry.role as any, { name: entry.name, exact: false }).nth(entry.nth);
    const clickDesc = `${ref} → ${entry.role} "${entry.name}" (nth=${entry.nth})`;

    // --- 1. Playwright native click ---
    try {
      await locator.click({ timeout: 3000 });
      await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(300);
      return {
        text: `Clicked ${clickDesc}. Page updated. Current URL: ${page.url()}`,
        updatedSnapshot,
      };
    } catch {
      // Native click failed — try overlay dismiss next.
    }

    // --- 2. Overlay dismiss + retry ---
    // Dismiss modals/dropdowns with Escape + viewport center click, then retry.
    try {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
      const viewport = page.viewportSize() ?? { width: 1280, height: 720 };
      await page.mouse.click(viewport.width / 2, viewport.height / 2);
      await page.waitForTimeout(200);
      await locator.click({ timeout: 3000 });
      await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(300);
      vlog.log(`  [click] ref ${ref} succeeded after overlay dismiss`);
      return {
        text: `Clicked ${clickDesc}. Page updated. Current URL: ${page.url()}`,
        updatedSnapshot,
      };
    } catch {
      // Overlay dismiss didn't help — try JS dispatch next.
    }

    // --- 3. JS dispatchEvent fallback ---
    // Playwright's native click fails on elements inside animating carousels,
    // behind transparent gradient overlays, or under analytics tracking divs.
    // dispatchEvent('click') fires the event directly on the DOM node, bypassing
    // Playwright's stability and hit-test checks.
    // Skip this for genuinely disabled elements — those should fail definitively.
    try {
      const isDisabled = await locator.evaluate(
        (el) => (el as any).disabled || el.getAttribute('aria-disabled') === 'true',
      );

      if (isDisabled) {
        vlog.log(`  [click] ref ${ref} is disabled — skipping JS fallback`);
        return {
          text:
            `Element ${clickDesc} is disabled. ` + `The site has intentionally deactivated this control. Do NOT retry.`,
          updatedSnapshot,
        };
      }

      await locator.dispatchEvent('click');
      await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(300);
      vlog.log(`  [click] ref ${ref} succeeded via JS dispatchEvent`);
      return {
        text: `Clicked ${clickDesc}. Page updated. Current URL: ${page.url()}`,
        updatedSnapshot,
      };
    } catch {
      // All ref-based strategies exhausted — fall through to role/text fallbacks.
    }
  }

  // --- Strategy 4a: Role-based click (when the LLM provides a role) ---
  // page.getByRole() targets elements by their ARIA role and accessible name.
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

  // --- Strategy 4b: Text-based click (fallback, broadest matching) ---
  // page.getByText() uses partial matching — "Swap" matches "Swap Now".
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

  // --- Definitive failure for present-but-unclickable elements ---
  // If the ref resolved in the refMap but all 4 strategies (including JS dispatch)
  // failed, the element is genuinely non-interactive — detached from the DOM tree
  // or gated behind a prerequisite interaction.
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
Element ${ref} (${entry.role} "${entry.name}") could not be clicked by any method — \
it may require a prerequisite interaction. Do NOT retry clicking this element.`;
    if (nearby.length > 0) {
      msg += `\nNearby interactive elements that may need activation first:\n${nearby.map((n) => `  ${n}`).join('\n')}`;
    }

    return { text: msg, updatedSnapshot };
  }

  // Generic failure — element not found in the DOM at all
  const tried = [ref && `ref ${ref}`, role && `role: ${role}`, text && `text: "${text}"`].filter(Boolean).join(', ');
  return {
    text:
      `Could not find or click element (tried: ${tried || 'no valid input'}). ` +
      `Call snapshot_interactive to get fresh refs — the page may have changed.`,
    updatedSnapshot,
  };
}
