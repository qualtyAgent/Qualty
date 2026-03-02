// ============================================
// tools/fillForm.ts — Fill multiple form fields in one tool call
// ============================================
// Saves LLM calls when a form has several inputs visible at once.
// Instead of one type_text call per field (each costing an LLM round-trip),
// the agent sends a single fill_form with an array of {ref, value} pairs.
//
// Resolution strategy per field mirrors type_text:
//   1. Ref-based (@eN from snapshot) -> getByRole().nth()
//   2. Fallback: label/placeholder text match
//
// If any individual field fails, the tool continues filling the rest
// and reports which fields succeeded/failed in the result.

import { Page } from 'playwright';

import { VLog } from '../logger';
import { RefEntry, SnapshotResult } from '../types';
import { extractDOM } from '../utils/domSummary';

/** Shape of each entry in the LLM-provided `fields` array. */
interface FieldEntry {
  ref?: string;
  label?: string;
  value: string;
}

export interface FillFormResult {
  text: string;
  guidanceRequested: boolean;
  updatedSnapshot?: SnapshotResult;
}

/**
 * Resolves a Playwright locator for a single field entry.
 * Tries ref-based resolution first (most precise), then falls back to
 * label/placeholder text matching — same cascade as type_text.
 */
const resolveFieldLocator = async (
  page: Page,
  entry: FieldEntry,
  refMap: Map<string, RefEntry>,
) => {
  // Strategy 1: ref-based — "@e4" -> getByRole(role, { name }).nth(nth)
  if (entry.ref && refMap.has(entry.ref)) {
    const refEntry = refMap.get(entry.ref)!;
    const candidate = page.getByRole(refEntry.role as any, { name: refEntry.name, exact: false }).nth(refEntry.nth);
    if ((await candidate.count()) > 0) return candidate;
  }

  // Strategy 2: label text — matches <label> elements or aria-label
  if (entry.label) {
    const byLabel = page.getByLabel(entry.label, { exact: false }).first();
    if ((await byLabel.count()) > 0) return byLabel;

    // Strategy 3: placeholder text
    const byPlaceholder = page.getByPlaceholder(entry.label, { exact: false }).first();
    if ((await byPlaceholder.count()) > 0) return byPlaceholder;
  }

  return null;
};

/**
 * Executes the fill_form tool — fills multiple input fields in one step.
 *
 * Iterates through the `fields` array, resolves each locator, calls
 * locator.fill(value). Reports per-field success/failure so the LLM
 * knows exactly which fields worked.
 */
export const executeFillForm = async (
  page: Page,
  toolInput: Record<string, unknown>,
  refMap: Map<string, RefEntry>,
  vlog: VLog,
): Promise<FillFormResult> => {
  const rawFields = toolInput.fields;

  if (!Array.isArray(rawFields) || rawFields.length === 0) {
    return { text: 'Error: fill_form requires a non-empty "fields" array.', guidanceRequested: false };
  }

  const fields = rawFields as FieldEntry[];
  let updatedSnapshot: SnapshotResult | undefined;
  let activeRefMap = refMap;

  // Stale ref recovery: if ANY ref in the batch is missing from the current
  // refMap, take one fresh snapshot before processing. This avoids N separate
  // refreshes when the page changed since the last snapshot.
  const hasStaleRef = fields.some((f) => f.ref && !refMap.has(f.ref));
  if (hasStaleRef) {
    vlog.log('  [fill_form] REF_STALE_REFRESH — at least one ref not in current refMap, refreshing snapshot');
    try {
      const fresh = await extractDOM(page);
      updatedSnapshot = fresh;
      activeRefMap = fresh.refs;
      vlog.log(`  [fill_form] Fresh snapshot: ${fresh.refs.size} refs, hash=${fresh.hash}`);
    } catch (err: any) {
      vlog.log(`  [fill_form] REF_STALE_REFRESH failed: ${err.message}`);
    }
  }

  const results: string[] = [];
  let filled = 0;

  for (const entry of fields) {
    const target = entry.ref || entry.label || '(unknown)';
    try {
      const locator = await resolveFieldLocator(page, entry, activeRefMap);
      if (!locator) {
        results.push(`${target}: NOT FOUND`);
        vlog.log(`  [fill_form] ${target} — locator not found, skipping`);
        continue;
      }
      await locator.fill(entry.value, { timeout: 3000 });
      results.push(`${target}: "${entry.value}"`);
      filled++;
      vlog.log(`  [fill_form] ${target} <- "${entry.value}"`);
    } catch (err: any) {
      results.push(`${target}: FAILED (${err.message})`);
      vlog.log(`  [fill_form] ${target} — fill failed: ${err.message}`);
    }
  }

  // Short wait for onChange/validation handlers to fire after filling all fields
  await page.waitForTimeout(500);

  const summary = `Filled ${filled}/${fields.length} fields: ${results.join('; ')}`;
  return { text: summary, guidanceRequested: false, updatedSnapshot };
};
