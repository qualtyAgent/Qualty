// ============================================
// tools/typeText.ts — Type into an input field
// ============================================
// Identifies the field using a cascading strategy:
// 1. Ref-based (if ref provided): resolve @eN → getByRole().nth()
// 2. Role-based (if role provided): getByRole(role, { name: field })
// 3. By placeholder text: getByPlaceholder(field)
// 4. By label text: getByLabel(field)
// 5. By CSS selector: input/textarea with matching placeholder attribute
// 6. Fallback: first text input on the page
//
// STALE REF RECOVERY (FIX 2):
// If the provided ref is not in the current refMap, we automatically call
// extractDOM() to get a fresh snapshot and retry the ref lookup once.
// The fresh snapshot is returned as updatedSnapshot so the investigator
// loop can update its state.

import { Page } from 'playwright';

import { VLog } from '../logger';
import { RefEntry, SnapshotResult } from '../types';
import { extractDOM } from '../utils/domSummary';

// TypeText result type — extends the base tool result with optional updatedSnapshot.
export interface TypeTextResult {
  text: string;
  guidanceRequested: boolean;
  updatedSnapshot?: SnapshotResult; // Set when stale-ref recovery triggered a refresh
}

// Execute the "type_text" tool — type text into an input field.
// toolInput.ref (optional, preferred): Ref ID from the snapshot (e.g., "@e4").
// toolInput.field (required): Placeholder, label, or accessible name identifying the input.
// toolInput.text (required): The text to type into the field.
// toolInput.role (optional): The ARIA role from the snapshot (textbox, searchbox, etc.).
// refMap: The current ref-to-RefEntry lookup map from the latest snapshot.
// vlog: Logger for stale-ref recovery events.
export async function executeTypeText(
  page: Page,
  toolInput: Record<string, unknown>,
  refMap: Map<string, RefEntry>,
  vlog: VLog,
): Promise<TypeTextResult> {
  const ref = toolInput.ref as string | undefined;
  const field = toolInput.field as string;
  const text = toolInput.text as string;
  const role = toolInput.role as string | undefined;

  // Guard: LLM occasionally omits the required 'text' parameter.
  // Without this, locator.fill(undefined) crashes and — combined with the
  // executeTool safety net — would kill the investigation instead of recovering.
  if (!text) {
    return { text: "Error: type_text requires a 'text' parameter with the value to type", guidanceRequested: false };
  }

  // Track whether we refreshed the snapshot (for returning updatedSnapshot)
  let updatedSnapshot: SnapshotResult | undefined;

  // The refMap we'll actually use for resolution — may get replaced by a fresh one
  let activeRefMap = refMap;

  // --- Stale ref recovery ---
  // If the LLM provided a ref but it's not in the current refMap, take a fresh
  // snapshot and retry the ref lookup once before falling through to other strategies.
  if (ref && !refMap.has(ref)) {
    vlog.log(`  [type_text] REF_STALE_REFRESH ref=${ref} — not in current refMap, taking fresh snapshot`);
    try {
      const freshSnapshot = await extractDOM(page);
      updatedSnapshot = freshSnapshot;
      activeRefMap = freshSnapshot.refs;
      vlog.log(`  [type_text] Fresh snapshot: ${freshSnapshot.refs.size} refs, hash=${freshSnapshot.hash}`);
    } catch (err: any) {
      vlog.log(`  [type_text] REF_STALE_REFRESH failed: ${err.message}`);
    }
  }

  try {
    let locator;

    // --- Strategy 1: Ref-based (when the LLM provides a ref from the snapshot) ---
    // Refs like "@e4" map to a RefEntry with {role, name, nth}.
    // We resolve it using getByRole(role, { name }).nth(nth) for exact targeting.
    if (ref && activeRefMap.has(ref)) {
      const entry = activeRefMap.get(ref)!;
      const candidate = page.getByRole(entry.role as any, { name: entry.name, exact: false }).nth(entry.nth);
      if ((await candidate.count()) > 0) locator = candidate;
    }

    // --- Strategy 2: Role-based (when the LLM provides a role from the aria snapshot) ---
    // page.getByRole() targets elements by their ARIA role and accessible name.
    if (!locator && role) {
      const candidate = page.getByRole(role as any, { name: field, exact: false }).first();
      if ((await candidate.count()) > 0) locator = candidate;
    }

    // --- Strategy 3: By placeholder text ---
    // Many input fields have placeholder="Search tokens..." which getByPlaceholder matches.
    if (!locator) {
      const candidate = page.getByPlaceholder(field, { exact: false }).first();
      if ((await candidate.count()) > 0) locator = candidate;
    }

    // --- Strategy 4: By label text ---
    // Some forms use <label> elements associated with inputs via htmlFor/aria-labelledby.
    if (!locator) {
      const candidate = page.getByLabel(field, { exact: false }).first();
      if ((await candidate.count()) > 0) locator = candidate;
    }

    // --- Strategy 5: CSS attribute selector ---
    // Direct CSS match on placeholder attribute (case-insensitive).
    if (!locator) {
      const candidate = page.locator(`input[placeholder*="${field}" i], textarea[placeholder*="${field}" i]`).first();
      if ((await candidate.count()) > 0) locator = candidate;
    }

    // --- Strategy 6: Fallback — first text input on the page ---
    // Last resort: just grab the first visible text input.
    if (!locator) {
      locator = page.locator('input[type="text"], input:not([type]), textarea').first();
    }

    // Fill the field with the provided text (clears existing value first).
    await locator.fill(text, { timeout: 3000 });

    // If submit=true, press Enter to submit the input (chat messages, search, forms).
    // Uses page.keyboard.press to dispatch a real keyboard event on the focused element.
    if (toolInput.submit) {
      await page.keyboard.press('Enter');
    }

    // Short wait for any onChange/submit handlers or debounced search to fire
    await page.waitForTimeout(500);

    const target = ref ? `ref ${ref}` : `field "${field}"`;
    const submitSuffix = toolInput.submit ? ' and pressed Enter' : '';
    return { text: `Typed "${text}" into ${target}${submitSuffix}.`, guidanceRequested: false, updatedSnapshot };
  } catch {
    const tried = [ref && `ref ${ref}`, role && `role: ${role}`, `field: "${field}"`].filter(Boolean).join(', ');
    return {
      text: `Could not find input field (tried: ${tried}).`,
      guidanceRequested: false,
      updatedSnapshot,
    };
  }
}
