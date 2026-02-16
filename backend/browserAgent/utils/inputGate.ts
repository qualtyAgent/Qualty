// ============================================
// utils/inputGate.ts — Input Gate Resolver
// ============================================
// Detects, classifies, resolves, and verifies input-gated UI states.
//
// An "input gate" is when a required input field must be filled before
// the UI flow can continue (e.g., "Enter token address" → "Set Token"
// → "Copy URL" where Copy URL buttons stay disabled until a token is set).
//
// This module replaces the old inputGateDetector.ts with a complete
// pipeline: detect → classify → resolve (deterministically) → verify unlock.
// The Opus LLM mini-loop is only called as a last-resort fallback when
// the deterministic resolver can't handle the input type.

import { Page } from "playwright";
import { SnapshotResult } from "../types";
import { VerifyLogger } from "../logger";

// ============================================
// Types
// ============================================

// What kind of input the gate is expecting.
// Used to pick the right default value or on-page extraction strategy.
// "search" and "chat" are special — they need contextual LLM-generated content,
// so they're excluded from the deterministic input gate resolver.
export type InputType =
  | "solana_address"
  | "evm_address"
  | "url"
  | "email"
  | "username"
  | "search"
  | "chat"
  | "numeric"
  | "generic";

// Where the resolved value came from — useful for debugging and logging.
export type ValueSource = "onpage" | "default" | "llm";

// Result from the detection phase — describes the gate and its components.
export interface InputGateDetection {
  detected: boolean; // Whether all detection conditions are met
  textboxRef: string | null; // Best textbox ref to fill (preferred first)
  textboxName: string; // Placeholder/label text of the textbox
  classifiedType: InputType; // What kind of input is needed
  submitRef: string | null; // Enabled submit/confirm button ref (click BEFORE disabled CTAs)
  submitLabel: string; // Label of the submit button (for logging)
  disabledCtaRefs: string[]; // Refs of disabled CTA buttons
  disabledCtaLabels: string[]; // Labels of disabled CTA buttons
  allTextboxRefs: string[]; // All textbox refs found (for fallback)
}

// Result from the resolution phase — the value to type and buttons to click.
export interface InputGateResolution {
  value: string; // Value to type into the textbox
  source: ValueSource; // Where the value came from
  submitRef: string | null; // Intermediate submit button (click AFTER typing, BEFORE CTA)
  submitLabel: string; // Label of the submit button (for logging)
  ctaRef: string | null; // Final CTA button to click after submit (null = no match)
  ctaLabel: string; // Label of the CTA button (for logging)
}

// Combined result of the full input gate pipeline (detect + resolve + verify).
export interface InputGateResult {
  detection: InputGateDetection;
  resolution: InputGateResolution | null; // null if not detected or resolution failed
  unlockSuccess: boolean; // Did the unlock verification pass?
}

// ============================================
// CTA and input pattern constants
// ============================================

// Expanded CTA gate pattern — specific action labels that indicate an input-gated workflow.
// These buttons typically start disabled and become enabled after filling an input.
const CTA_GATE_PATTERN =
  /(copy url|generate|submit|continue|set token|preview|export|create|save|confirm|connect|start|swap|send|mint|bridge|set$)/i;

// Intermediate submit button pattern — ENABLED buttons that must be clicked AFTER
// typing a value and BEFORE the disabled CTAs become enabled. Examples:
// "Set Token" on livesuite.app, "Submit" on form pages, "Apply" on config UIs.
// These are the "confirm input" buttons in a two-step flow:
// Type value → Click submit → Disabled CTAs become enabled.
const SUBMIT_BUTTON_PATTERN =
  /(set token|set$|submit|apply|go|confirm|ok|update|save|continue|preview|look ?up|lookup)/i;

// Preferred input pattern — textbox names/placeholders suggesting domain-relevant fields.
// Fields matching this pattern are ranked higher as the "best" textbox to fill.
// NOTE: "search" is intentionally excluded — search fields filter content, they
// don't gate action CTAs (Copy URL, Generate, Export, etc.). The LLM investigator
// handles search queries directly via its own tool calls.
const PREFERRED_INPUT_PATTERN = /(token|mint|address|contract|id|symbol|email|url|paste|enter)/i;

// Feature flow URL patterns — URLs where input gates are expected.
// When matched, we trigger detection even on the first step (no samePageSteps >= 1 wait).
const FEATURE_FLOW_PATTERNS = [
  /\/widgets?\//i, /\/gallery/i, /\/builder/i, /\/generate/i, /\/create/i,
  /\/embed/i, /\/app\//i, /\/dashboard/i, /\/swap/i, /\/pool/i, /\/stake/i,
  /\/bridge/i, /\/trade/i, /\/mint/i, /\/launch/i, /\/tools?\//i, /\/deploy/i,
];

// ============================================
// Classification patterns — map textbox name/placeholder to InputType
// ============================================

// Each entry: [regex pattern, classified type]. First match wins.
// Order matters — more specific patterns before generic ones.
const CLASSIFICATION_RULES: [RegExp, InputType][] = [
  [/(token|mint|address|contract|solana|sol)/i, "solana_address"],
  [/(0x|ethereum|eth|evm|wallet)/i, "evm_address"],
  [/(url|link|website|http|embed)/i, "url"],
  [/(email|@)/i, "email"],
  [/(username|handle|name|user)/i, "username"],
  [/(search|find|query|filter)/i, "search"],
  [/(message|chat|type a message|say something|write a reply)/i, "chat"],
  [/(amount|number|quantity|price|value)/i, "numeric"],
];

// ============================================
// Safe default values per InputType
// ============================================
// Used when no on-page value is found. These are syntactically valid
// test values that won't cause errors but will trigger the UI flow.
const SAFE_DEFAULTS: Record<InputType, string> = {
  solana_address: "So11111111111111111111111111111111111111112", // Wrapped SOL — always valid on-chain
  evm_address: "0x0000000000000000000000000000000000000000", // Zero address — syntactically valid
  url: "https://example.com",
  email: "test@example.com",
  search: "test",
  chat: "hello",
  numeric: "1",
  username: "test",
  generic: "test",
};

// ============================================
// classifyInput — determine what type of value a textbox expects
// ============================================
// Matches the textbox placeholder/label/name against classification rules.
// Returns "generic" if no specific pattern matches.
export function classifyInput(textboxName: string): InputType {
  for (const [pattern, type] of CLASSIFICATION_RULES) {
    if (pattern.test(textboxName)) return type;
  }
  return "generic";
}

// ============================================
// detectInputGate — check if the current page has an input gate
// ============================================
// Scans the snapshot for textboxes and probes for disabled CTA buttons.
// Returns a detection result with the best textbox ref and classified type.
//
// Detection conditions (ALL must be true):
// 1. At least one textbox/searchbox/combobox in snapshot
// 2. At least one disabled button on the page
// 3. A CTA label matching CTA_GATE_PATTERN is disabled
// 4. Same URL for >= 1 step OR current URL matches a feature flow pattern
export async function detectInputGate(
  page: Page,
  snapshot: SnapshotResult | null,
  samePageSteps: number,
  vlog: VerifyLogger,
): Promise<InputGateDetection> {
  // Default: no gate detected
  const noGate: InputGateDetection = {
    detected: false,
    textboxRef: null,
    textboxName: "",
    classifiedType: "generic",
    submitRef: null,
    submitLabel: "",
    disabledCtaRefs: [],
    disabledCtaLabels: [],
    allTextboxRefs: [],
  };

  if (!snapshot) return noGate;

  // --- Condition 1: Find textbox/searchbox/combobox refs from snapshot ---
  // Split into "preferred" (name matches relevant pattern) and "fallback".
  const inputRoles = new Set(["textbox", "searchbox", "combobox"]);
  const preferred: { ref: string; name: string }[] = [];
  const fallback: { ref: string; name: string }[] = [];

  for (const el of snapshot.compactJSON) {
    if (inputRoles.has(el.role)) {
      if (PREFERRED_INPUT_PATTERN.test(el.name)) {
        preferred.push({ ref: el.ref, name: el.name });
      } else {
        fallback.push({ ref: el.ref, name: el.name });
      }
    }
  }

  // Best candidates first, then fallback
  const allInputs = [...preferred, ...fallback];
  if (allInputs.length === 0) return noGate;

  // --- Filter out search/chat-classified textboxes ---
  // Search fields (classified as "search") filter content — they don't gate
  // action CTAs like "Copy URL", "Generate", "Export". Chat/message fields
  // (classified as "chat") need contextual LLM-generated content, not a
  // deterministic default. Excluding them prevents false positives where e.g.
  // a "Search streams..." box or "Type a message..." box is incorrectly
  // identified as the gate while the real gate is a data-entry field.
  const EXCLUDED_TYPES: Set<InputType> = new Set(["search", "chat"]);
  const gateEligibleInputs = allInputs.filter((input) => !EXCLUDED_TYPES.has(classifyInput(input.name)));
  if (gateEligibleInputs.length === 0) {
    // All textboxes are search/chat fields — no input gate
    return noGate;
  }

  // --- Rank by specificity score ---
  // Among non-search textboxes, prefer those with the most specific classified
  // type. Solana/EVM address fields are the strongest signal (they always gate
  // crypto CTAs). URL/email fields are medium. Generic fields are weakest.
  // This ensures "Paste your token mint address here..." always beats
  // "Enter a value" when both are present.
  const SPECIFICITY_SCORES: Record<InputType, number> = {
    solana_address: 10, // Strongest: crypto-specific, always gates crypto CTAs
    evm_address: 10,    // Strongest: crypto-specific
    url: 7,             // Medium: gates embed/preview CTAs
    email: 5,           // Medium: gates account-related CTAs
    numeric: 4,         // Lower: could be amount/price, less specific
    username: 3,        // Lower: could be any user field
    generic: 1,         // Weakest: no clear signal
    search: 0,          // Already filtered out above — included for completeness
    chat: 0,            // Already filtered out above — included for completeness
  };

  // Sort by specificity (highest first), keeping original order as tiebreaker
  const rankedInputs = gateEligibleInputs.slice().sort((a, b) => {
    const scoreA = SPECIFICITY_SCORES[classifyInput(a.name)] ?? 0;
    const scoreB = SPECIFICITY_SCORES[classifyInput(b.name)] ?? 0;
    return scoreB - scoreA; // Higher score first
  });

  // Pick the best non-search textbox — highest specificity wins
  const bestInput = rankedInputs[0];

  // --- Conditions 2 & 3: Check for disabled buttons + CTA pattern match ---
  // JS probe: grabs all disabled button labels and their data attributes.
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

  let disabledLabels: string[] = [];
  let disabledTotal = 0;

  try {
    const probeResult = (await page.evaluate(CTA_PROBE_JS)) as {
      disabledLabels: string[];
      disabledTotal: number;
    };
    disabledLabels = probeResult.disabledLabels;
    disabledTotal = probeResult.disabledTotal;
  } catch {
    // JS probe failed — can't detect gate
    return noGate;
  }

  // Condition 2: at least one disabled button on the page
  if (disabledTotal === 0) return noGate;

  // Condition 3: at least one disabled CTA matches the gate pattern
  const matchingCtaLabels = disabledLabels.filter((label) => CTA_GATE_PATTERN.test(label));
  if (matchingCtaLabels.length === 0) return noGate;

  // --- Condition 4: Timing / URL condition ---
  // Either on the same URL for >= 1 step, or URL matches a feature flow pattern.
  const currentUrl = page.url();
  const inFeatureFlow = FEATURE_FLOW_PATTERNS.some((p) => p.test(currentUrl));
  const stuckOnPage = samePageSteps >= 1;

  if (!stuckOnPage && !inFeatureFlow) return noGate;

  // --- Find CTA refs in snapshot that match disabled labels ---
  // We need the ref to click after typing the value.
  const ctaRefs: string[] = [];
  for (const el of snapshot.compactJSON) {
    if (el.role === "button" && matchingCtaLabels.some((label) => el.name.toLowerCase().includes(label.toLowerCase()))) {
      ctaRefs.push(el.ref);
    }
  }

  // --- Find intermediate submit button ---
  // Many input-gated UIs have a two-step flow: Type value → Click "Set Token" →
  // Disabled CTAs become enabled. The submit button is ENABLED and appears between
  // the textbox and the disabled CTAs in the snapshot. Without this, the deterministic
  // resolver would try to click a disabled CTA directly (which fails).
  //
  // Strategy: Find enabled buttons matching SUBMIT_BUTTON_PATTERN that appear
  // AFTER the textbox ref in the snapshot order. The disabled CTA labels act as
  // a negative filter — we don't want to match "Copy URL" here.
  const disabledLabelSet = new Set(matchingCtaLabels.map((l) => l.toLowerCase()));
  let submitRef: string | null = null;
  let submitLabel = "";
  let pastTextbox = false;

  for (const el of snapshot.compactJSON) {
    // Track when we pass the textbox — submit buttons should come after it
    if (el.ref === bestInput.ref) {
      pastTextbox = true;
      continue;
    }
    // Only look at buttons after the textbox
    if (!pastTextbox || el.role !== "button") continue;
    // Skip buttons that match disabled CTA labels (those are the final goal, not submit)
    if (disabledLabelSet.has(el.name.toLowerCase())) continue;
    // Match against submit pattern
    if (SUBMIT_BUTTON_PATTERN.test(el.name)) {
      submitRef = el.ref;
      submitLabel = el.name;
      break; // Take the first match (closest to textbox)
    }
  }

  // Classify the textbox to determine what kind of value to fill
  const classifiedType = classifyInput(bestInput.name);

  vlog.log(
    `[INPUT_GATE] detected type=${classifiedType} ref=${bestInput.ref} name="${bestInput.name}" ` +
      `submit=${submitRef ? `${submitRef} ("${submitLabel}")` : "none"} ` +
      `disabledCTAs=[${matchingCtaLabels.join(", ")}] ctaRefs=[${ctaRefs.join(", ")}]`,
  );

  return {
    detected: true,
    textboxRef: bestInput.ref,
    textboxName: bestInput.name,
    classifiedType,
    submitRef,
    submitLabel,
    disabledCtaRefs: ctaRefs,
    disabledCtaLabels: matchingCtaLabels,
    allTextboxRefs: rankedInputs.map((i) => i.ref),
  };
}

// ============================================
// resolveValue — find a value to type into the textbox
// ============================================
// Resolution priority:
// 1. On-page values (URL params, __NEXT_DATA__, localStorage, visible text)
// 2. Safe default for the classified type
// 3. null (only if classified type is "generic" with no good default)
//
// No LLM calls — fully deterministic.
export async function resolveValue(
  page: Page,
  detection: InputGateDetection,
  vlog: VerifyLogger,
): Promise<InputGateResolution | null> {
  const { classifiedType, submitRef, submitLabel, disabledCtaRefs, disabledCtaLabels } = detection;

  // Best CTA ref to click after submit (first match from snapshot)
  const ctaRef = disabledCtaRefs.length > 0 ? disabledCtaRefs[0] : null;
  const ctaLabel = disabledCtaLabels.length > 0 ? disabledCtaLabels[0] : "";

  // --- Step 1: Try to find a value on the page ---
  // Different extraction strategies based on classified type.
  const onPageValue = await tryOnPageExtraction(page, classifiedType, vlog);
  if (onPageValue) {
    vlog.log(`[INPUT_GATE] resolved value="${onPageValue.slice(0, 60)}..." source=onpage`);
    return { value: onPageValue, source: "onpage", submitRef, submitLabel, ctaRef, ctaLabel };
  }

  // --- Step 2: Use safe default ---
  const defaultValue = SAFE_DEFAULTS[classifiedType];
  vlog.log(`[INPUT_GATE] resolved value="${defaultValue}" source=default (type=${classifiedType})`);
  return { value: defaultValue, source: "default", submitRef, submitLabel, ctaRef, ctaLabel };
}

// ============================================
// tryOnPageExtraction — look for a usable value already on the page
// ============================================
// Runs a JS probe that searches URL params, __NEXT_DATA__, localStorage,
// and visible text for values matching the classified input type.
// Returns the first valid match, or null if nothing found.
async function tryOnPageExtraction(
  page: Page,
  classifiedType: InputType,
  vlog: VerifyLogger,
): Promise<string | null> {
  // Build the extraction JS based on classified type.
  // For Solana addresses: look for Base58 strings of 32-44 chars.
  // For EVM addresses: look for 0x-prefixed 42-char hex strings.
  // For URLs: look for http(s) strings in text content.
  // For other types: skip on-page extraction (defaults are fine).
  let extractionRegex: string;
  let extractionName: string;

  switch (classifiedType) {
    case "solana_address":
      // Base58 Solana address: 32-44 alphanumeric chars (no 0, O, I, l)
      extractionRegex = "[1-9A-HJ-NP-Za-km-z]{32,44}";
      extractionName = "Solana address";
      break;
    case "evm_address":
      // EVM address: 0x followed by 40 hex chars
      extractionRegex = "0x[0-9a-fA-F]{40}";
      extractionName = "EVM address";
      break;
    case "url":
      // URL: http(s)://...
      extractionRegex = "https?://[^\\s\"'<>]{5,200}";
      extractionName = "URL";
      break;
    default:
      // Other types (email, search, numeric, etc.) — defaults are fine,
      // no point scanning the page for them.
      return null;
  }

  // Solana addresses require mixed case validation — hex UUIDs from localStorage
  // (e.g., "7569c63c696a4e8aeb3217c1b1332bd7") are all-lowercase and match
  // the Base58 charset but are NOT real Solana addresses. Real Base58 addresses
  // always contain both uppercase AND lowercase letters.
  const needsMixedCaseCheck = classifiedType === "solana_address";

  // JS probe: search URL params → __NEXT_DATA__ → visible text
  // (localStorage is skipped for crypto addresses — too many UUID false positives)
  const EXTRACT_JS = `
(() => {
  const regex = new RegExp("${extractionRegex}");
  const needsMixedCase = ${needsMixedCaseCheck};
  const results = [];

  // Validate that a candidate has mixed case (uppercase AND lowercase).
  // Real Solana Base58 addresses always have both. Hex UUIDs are all-lowercase.
  function isValidCandidate(val) {
    if (!needsMixedCase) return true;
    return /[A-Z]/.test(val) && /[a-z]/.test(val);
  }

  // 1. URL query params
  try {
    const params = new URLSearchParams(window.location.search);
    for (const [, v] of params) {
      const m = v.match(regex);
      if (m && isValidCandidate(m[0])) results.push({ source: "url_param", value: m[0] });
    }
  } catch {}

  // 2. URL path segments
  try {
    const segments = window.location.pathname.split("/");
    for (const seg of segments) {
      const m = seg.match(regex);
      if (m && isValidCandidate(m[0])) results.push({ source: "url_path", value: m[0] });
    }
  } catch {}

  // 3. __NEXT_DATA__ (Next.js SSR props)
  try {
    const nd = document.getElementById("__NEXT_DATA__");
    if (nd) {
      const text = nd.textContent || "";
      const matches = text.match(new RegExp(regex.source || "${extractionRegex}", "g"));
      if (matches) {
        for (const m of matches.slice(0, 3)) {
          if (isValidCandidate(m)) results.push({ source: "next_data", value: m });
        }
      }
    }
  } catch {}

  // 4. Visible text on page (limited to first 10000 chars to avoid perf issues)
  // localStorage is intentionally skipped — it contains session UUIDs, auth tokens,
  // and other hex strings that false-match the Base58 regex.
  try {
    const text = document.body.innerText.slice(0, 10000);
    const matches = text.match(new RegExp("${extractionRegex}", "g"));
    if (matches) {
      for (const m of matches.slice(0, 3)) {
        if (isValidCandidate(m)) results.push({ source: "visible_text", value: m });
      }
    }
  } catch {}

  return results.slice(0, 5);
})()`;

  try {
    const results = (await page.evaluate(EXTRACT_JS)) as { source: string; value: string }[];
    if (results.length > 0) {
      vlog.log(`[INPUT_GATE] on-page extraction found ${results.length} ${extractionName} candidates`);
      vlog.log(`[INPUT_GATE] best: "${results[0].value.slice(0, 60)}" from ${results[0].source}`);
      return results[0].value;
    }
  } catch (err: any) {
    vlog.log(`[INPUT_GATE] on-page extraction failed: ${err.message}`);
  }

  return null;
}

// ============================================
// capturePreUnlockState — snapshot toast/alert count BEFORE typing + clicking
// ============================================
// Call this before type_text + click so we can compare pre vs post state.
// Returns the count of toast/alert elements currently on the page.
export async function capturePreUnlockState(page: Page): Promise<number> {
  try {
    // Count existing toast/alert elements — we'll compare after unlock
    // to detect NEW toasts (not pre-existing ones like aria-live regions).
    return (await page.evaluate(`
      document.querySelectorAll("[role=alert], [aria-live=polite], [aria-live=assertive], .toast, .notification").length
    `)) as number;
  } catch {
    return 0;
  }
}

// ============================================
// verifyUnlock — check if typing + clicking actually unblocked the gate
// ============================================
// After type_text + click, we verify the unlock succeeded by checking:
// 1. Disabled button count dropped
// 2. URL changed
// 3. NEW toast/alert appeared (compare pre vs post count — not pre-existing ones)
// Returns true if any success signal is detected.
export async function verifyUnlock(
  page: Page,
  preDisabledCount: number,
  preUrl: string,
  preToastCount: number,
  vlog: VerifyLogger,
): Promise<boolean> {
  // Small delay to let UI react to the click
  await page.waitForTimeout(500);

  // Check all success signals in one JS probe
  const VERIFY_JS = `
(() => {
  // Count currently disabled buttons
  const buttons = document.querySelectorAll("button");
  let disabledCount = 0;
  for (const btn of buttons) {
    if (btn.disabled || btn.getAttribute("aria-disabled") === "true") disabledCount++;
  }

  // Count current toast/alert elements (we compare against preToastCount
  // to detect only NEW toasts that appeared after our action)
  const alerts = document.querySelectorAll("[role=alert], [aria-live=polite], [aria-live=assertive], .toast, .notification");
  const toastCount = alerts.length;

  return { disabledCount, toastCount };
})()`;

  try {
    const postState = (await page.evaluate(VERIFY_JS)) as {
      disabledCount: number;
      toastCount: number;
    };

    const currentUrl = page.url();

    // Success signal 1: disabled buttons decreased
    if (postState.disabledCount < preDisabledCount) {
      vlog.log(
        `[INPUT_GATE] unlock success: disabled buttons ${preDisabledCount}→${postState.disabledCount}`,
      );
      return true;
    }

    // Success signal 2: URL changed
    if (currentUrl !== preUrl) {
      vlog.log(`[INPUT_GATE] unlock success: URL changed ${preUrl} → ${currentUrl}`);
      return true;
    }

    // Success signal 3: NEW toast/alert appeared (count increased)
    // We compare against the pre-unlock count to avoid false positives
    // from pre-existing aria-live regions or persistent notifications.
    if (postState.toastCount > preToastCount) {
      vlog.log(
        `[INPUT_GATE] unlock success: new toast/alert detected (${preToastCount}→${postState.toastCount})`,
      );
      return true;
    }

    vlog.log(`[INPUT_GATE] unlock verification: no success signal detected`);
    return false;
  } catch (err: any) {
    vlog.log(`[INPUT_GATE] unlock verification failed: ${err.message}`);
    return false;
  }
}
