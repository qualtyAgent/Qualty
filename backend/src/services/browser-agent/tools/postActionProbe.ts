// ============================================
// tools/postActionProbe.ts — Deterministic post-click probe + evidence emission
// ============================================
// After the Investigator clicks an "action" button (Set, Save, Submit, Generate,
// Create, Copy, Export, Connect, Start), this probe runs WITHOUT an LLM call.
// It checks the page for signs of success (toasts, URL changes, output text)
// and automatically emits evidence artifacts.
//
// This is purely deterministic — no Sonnet/Opus calls. Runs JS in the page
// context to gather signals, then pushes evidence into the evidence array.

import { Page } from 'playwright';

import { VLog } from '../logger';
import { EvidenceArtifact } from '../types';

// --- Action keywords that trigger the post-action probe ---
// If the clicked element's resolved name/text contains any of these (case-insensitive),
// the probe fires after the click settles. These are generic action verbs, not
// domain-specific (no "mint", "swap", "stake" — those are for the LLM to handle).
const ACTION_KEYWORDS = ['set', 'save', 'submit', 'generate', 'create', 'copy', 'export', 'connect', 'start'];

// Check if a given label (the element's accessible name or visible text) matches
// any of the action keywords. Uses case-insensitive substring matching.
// Labels longer than 50 chars are rejected — they're descriptive text from
// navigation links or cards, not action buttons. Real action buttons are short:
// "Copy URL" (8), "Set Token" (9), "Submit" (6), "Connect Wallet" (14).
// Without this guard, a nav link like "Browse Templates Pick from pre-built
// designs. Enter your token, preview live, copy the URL." would false-match
// on "copy" buried in the description, triggering the post-action probe and
// monitors for what's really just page navigation.
export function isActionLabel(label: string): boolean {
  if (label.length > 50) return false;
  const lower = label.toLowerCase();
  return ACTION_KEYWORDS.some((kw) => lower.includes(kw));
}

// Result shape from the in-page JavaScript probe.
// All fields are simple primitives so they survive page.evaluate() serialization.
interface ProbeResult {
  url: string; // Current location.href after the action
  title: string; // Current document.title
  toasts: string[]; // Last 3 visible short messages from toast/aria-live regions
  disabledButtonsCount: number; // Count of buttons with disabled=true
  anyOutputUrlLikeText: string[]; // First 2 http(s) URLs found in visible text
}

// JavaScript code executed in the page context to gather deterministic signals.
// Runs after a click on an action button — no network requests, just DOM reads.
const PROBE_JS = `
(() => {
  // Gather basic page state
  const url = location.href;
  const title = document.title;

  // Look for toast messages in common toast containers + aria-live regions.
  // Many frameworks use role="alert", role="status", aria-live="polite/assertive",
  // or class names containing "toast", "notification", "snackbar".
  const toastSelectors = [
    '[role="alert"]',
    '[role="status"]',
    '[aria-live="polite"]',
    '[aria-live="assertive"]',
    '.toast', '.Toastify', '.snackbar', '.notification',
    '[class*="toast" i]', '[class*="snack" i]', '[class*="notif" i]',
  ];
  const toastTexts = new Set();
  for (const sel of toastSelectors) {
    try {
      document.querySelectorAll(sel).forEach(el => {
        const t = (el.textContent || '').trim();
        // Only capture short messages (likely toasts, not large content blocks)
        if (t && t.length > 0 && t.length < 200) toastTexts.add(t);
      });
    } catch {}
  }
  const toasts = [...toastTexts].slice(0, 3);

  // Count disabled buttons (may indicate form was submitted and locked)
  const disabledButtonsCount = document.querySelectorAll('button[disabled]').length;

  // Scan visible text for URL-like strings (http/https) — evidence of generated output
  const bodyText = document.body.innerText || '';
  const urlMatches = bodyText.match(/https?:\\/\\/[^\\s"'<>]{5,}/g) || [];
  // Return first 2 unique URLs, shortened to 200 chars each
  const seen = new Set();
  const anyOutputUrlLikeText = [];
  for (const u of urlMatches) {
    const short = u.slice(0, 200);
    if (!seen.has(short)) {
      seen.add(short);
      anyOutputUrlLikeText.push(short);
      if (anyOutputUrlLikeText.length >= 2) break;
    }
  }

  return { url, title, toasts, disabledButtonsCount, anyOutputUrlLikeText };
})()
`;

// Run the post-action probe after a click on an action button.
// Gathers deterministic signals and emits evidence artifacts.
// urlBefore: the page URL before the click (for detecting URL changes).
// actionLabel: the text/name of the clicked element (for logging).
export async function runPostActionProbe(
  page: Page,
  evidence: EvidenceArtifact[],
  urlBefore: string,
  actionLabel: string,
  vlog: VLog,
): Promise<void> {
  vlog.log(`  [POST_ACTION_PROBE] triggered by action: "${actionLabel}"`);

  let probe: ProbeResult;
  try {
    probe = (await page.evaluate(PROBE_JS)) as ProbeResult;
  } catch (err: any) {
    vlog.log(`  [POST_ACTION_PROBE] JS execution failed: ${err.message}`);
    // Still emit execution_attempted even if probe fails — we know the click happened
    evidence.push({
      type: 'ui',
      stage: 'execution_attempted',
      claim_fragment: actionLabel,
      location: page.url(),
      payload: `Clicked "${actionLabel}" action button. Post-action probe failed: ${err.message}`,
      strength: 'medium',
    });
    return;
  }

  // Build the probe payload as a concise JSON summary
  const probePayload = JSON.stringify({
    action: actionLabel,
    url: probe.url,
    title: probe.title,
    toasts: probe.toasts,
    disabledButtons: probe.disabledButtonsCount,
    outputUrls: probe.anyOutputUrlLikeText,
  });

  vlog.log(`  [POST_ACTION_PROBE] result: ${probePayload.slice(0, 300)}`);

  // Always emit execution_attempted — we clicked an action button
  evidence.push({
    type: 'ui',
    stage: 'execution_attempted',
    claim_fragment: actionLabel,
    location: probe.url,
    payload: `Clicked "${actionLabel}" action button. Probe: ${probePayload.slice(0, 400)}`,
    strength: 'medium',
  });

  // Check for signs of success — toast with success-like text, URL change,
  // or output URL generated by output-producing actions.
  const urlChanged = probe.url !== urlBefore;
  const successToast = probe.toasts.find((t) => {
    const lower = t.toLowerCase();
    return (
      lower.includes('copied') ||
      lower.includes('success') ||
      lower.includes('created') ||
      lower.includes('saved') ||
      lower.includes('generated') ||
      lower.includes('exported') ||
      lower.includes('done')
    );
  });
  const outputEligibleAction = /\b(copy|export|generate)\b/i.test(actionLabel);
  const outputUrls = probe.anyOutputUrlLikeText.filter((u) => !/skill\.md|skills?\.md|docs?/i.test(u));
  const hasOutputUrl = outputEligibleAction && outputUrls.length > 0;

  if (successToast || hasOutputUrl || urlChanged) {
    // Build a specific payload describing what success signal was detected
    const signals: string[] = [];
    if (successToast) signals.push(`toast: "${successToast}"`);
    if (hasOutputUrl) signals.push(`output URL(s): ${outputUrls.join(', ')}`);
    if (urlChanged) signals.push(`URL changed: ${urlBefore} → ${probe.url}`);

    const successPayload = `Action "${actionLabel}" succeeded. Signals: ${signals.join('; ')}`;
    vlog.log(`  [POST_ACTION_PROBE] success detected: ${successPayload.slice(0, 200)}`);

    evidence.push({
      type: 'ui',
      stage: 'execution_succeeded',
      claim_fragment: actionLabel,
      location: probe.url,
      payload: successPayload,
      strength: 'strong',
      auto: true,
    });
  }
}
