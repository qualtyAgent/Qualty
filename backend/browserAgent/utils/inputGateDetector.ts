// ============================================
// utils/inputGateDetector.ts — Deterministic input-gate detection
// ============================================
// Detects when the Investigator is stuck because a required input field
// must be filled before the UI flow can continue (e.g., "Enter token →
// Set Token → Copy URL" where Copy URL buttons are disabled until a
// token is entered).
//
// Detection conditions (ALL must be true):
// 1. Current snapshot has at least one textbox/searchbox/combobox
// 2. At least one disabled button exists on the page
// 3. A CTA label matching the gate pattern is disabled (e.g., "Copy URL",
//    "Generate", "Submit", "Set Token", "Preview", "Export")
// 4. Same URL for >= 1 step OR current URL matches a feature flow pattern
//    (e.g., /widgets/gallery, /swap, /builder)
//
// When detected, returns the best textbox ref to fill (preferring fields
// with token/address/id placeholders) and the disabled CTA labels.

import { Page } from "playwright";
import { SnapshotResult } from "../types";
import { VerifyLogger } from "../logger";

// --- CTA gate pattern ---
// Specific action labels that indicate an input-gated workflow.
// These are the buttons we expect to become enabled after filling an input.
// Matches: "Copy URL", "Generate", "Submit", "Continue", "Set Token",
// "Preview", "Export", and variations.
const CTA_GATE_PATTERN = /(copy url|generate|submit|continue|set token|preview|export)/i;

// --- Preferred input pattern ---
// Textbox names/placeholders suggesting domain-relevant input fields.
// Used to rank textbox refs — fields matching this pattern come first.
const PREFERRED_INPUT_PATTERN = /(token|mint|address|id|symbol|search|email)/i;

// --- Feature flow URL patterns ---
// URLs that look like they're inside a feature flow where input gates
// are expected. When the URL matches one of these, we trigger even on
// the first step at this URL (no samePageSteps >= 1 wait required).
const FEATURE_FLOW_PATTERNS = [
  /\/widgets?\//i, // /widgets/ or /widget/
  /\/gallery/i,
  /\/builder/i,
  /\/generate/i,
  /\/create/i,
  /\/embed/i,
  /\/app\//i,
  /\/dashboard/i,
  /\/swap/i,
  /\/pool/i,
  /\/stake/i,
  /\/bridge/i,
  /\/trade/i,
  /\/mint/i,
  /\/launch/i,
];

// Result from the deterministic input-gate check.
// When detected=true, textboxRefs[0] is the best field to fill and
// disabledCtaLabels has the button labels that should become enabled.
export interface InputGateResult {
  detected: boolean; // Whether all 4 conditions are met
  textboxRefs: string[]; // Ref IDs of textbox elements, best candidate first
  disabledCtaLabels: string[]; // Labels of disabled buttons matching CTA_GATE_PATTERN
  disabledButtonCount: number; // Total count of disabled buttons on page
}

// Run deterministic input gate detection.
// Checks all 4 conditions and returns the gate result with ref candidates.
// No LLM calls — only snapshot inspection + a quick JS probe.
export async function detectInputGate(
  page: Page,
  snapshot: SnapshotResult | null,
  samePageSteps: number,
  _vlog: VerifyLogger,
): Promise<InputGateResult> {
  // Default: no gate detected
  const result: InputGateResult = {
    detected: false,
    textboxRefs: [],
    disabledCtaLabels: [],
    disabledButtonCount: 0,
  };

  if (!snapshot) return result;

  // --- Condition 1: Find textbox/searchbox/combobox refs from snapshot ---
  // Split into "preferred" (name matches token/address pattern) and "fallback".
  // Preferred refs go first in the output array so Opus picks the most relevant one.
  const inputRoles = new Set(["textbox", "searchbox", "combobox"]);
  const preferred: string[] = []; // Refs whose name matches PREFERRED_INPUT_PATTERN
  const fallback: string[] = []; // All other input-capable refs

  for (const el of snapshot.compactJSON) {
    if (inputRoles.has(el.role)) {
      if (PREFERRED_INPUT_PATTERN.test(el.name)) {
        preferred.push(el.ref);
      } else {
        fallback.push(el.ref);
      }
    }
  }

  // Best candidates first, then fallback
  result.textboxRefs = [...preferred, ...fallback];

  // No textboxes on page → condition 1 fails, no input gate
  if (result.textboxRefs.length === 0) return result;

  // --- Conditions 2 & 3: Check for disabled buttons + CTA pattern match ---
  // Quick JS probe in page context — grabs all disabled button labels.
  // TypeScript doesn't check browser APIs in string-template JS (no DOM lib needed).
  const CTA_PROBE_JS = `
(() => {
  const buttons = document.querySelectorAll("button");
  const disabledLabels = [];
  let disabledTotal = 0;
  for (const btn of buttons) {
    const label = (btn.textContent || btn.getAttribute("aria-label") || "").trim();
    const isDisabled = btn.disabled || btn.getAttribute("aria-disabled") === "true";
    if (isDisabled) {
      disabledTotal++;
      if (label.length > 0 && label.length < 100) disabledLabels.push(label);
    }
  }
  return { disabledLabels, disabledTotal };
})()`;

  try {
    const probeResult = (await page.evaluate(CTA_PROBE_JS)) as {
      disabledLabels: string[];
      disabledTotal: number;
    };
    result.disabledButtonCount = probeResult.disabledTotal;

    // Filter to only labels matching the CTA gate pattern
    result.disabledCtaLabels = probeResult.disabledLabels.filter((label) =>
      CTA_GATE_PATTERN.test(label),
    );
  } catch {
    // JS probe failed — can't detect gate
    return result;
  }

  // Condition 2: at least one disabled button on the page
  if (result.disabledButtonCount === 0) return result;

  // Condition 3: at least one disabled CTA matches the gate pattern
  if (result.disabledCtaLabels.length === 0) return result;

  // --- Condition 4: Timing / URL condition ---
  // Either on the same URL for >= 1 step (agent has seen this page before),
  // OR the current URL matches a feature flow pattern (just navigated in).
  const currentUrl = page.url();
  const inFeatureFlow = FEATURE_FLOW_PATTERNS.some((p) => p.test(currentUrl));
  const stuckOnPage = samePageSteps >= 1;

  if (!stuckOnPage && !inFeatureFlow) return result;

  // All 4 conditions met — input gate detected
  result.detected = true;
  return result;
}
