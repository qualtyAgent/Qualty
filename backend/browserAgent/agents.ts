// ============================================
// agents.ts — Strategist, Judge, and Opus Advisor agent calls
// ============================================
// Contains system prompts for each agent role and the functions that
// call the Anthropic API for each agent. Also includes parseJSON helper.

// Anthropic SDK for calling Claude
import Anthropic from "@anthropic-ai/sdk";

// Config constants
import { anthropic, SONNET_MODEL, OPUS_MODEL, OPUS_TIMEOUT } from "./config";

// Internal types — includes computeActivationState for deterministic Judge overrides
import {
  EvidenceArtifact,
  PreflightReport,
  Learning,
  OpusResponse,
  JudgeVerdict,
  ClaimStatus,
  VerifyClaim,
  computeActivationState,
  InteractivityAnalysis,
} from "./types";

// Logger for debug output
import { VerifyLogger } from "./logger";

// ============================================
// System prompts for each agent
// ============================================

// Strategist: plans the investigation
const STRATEGIST_PROMPT = `You are a verification strategist for a crypto project larp detector. Given a claim about a crypto project, a preflight analysis of their website, and learnings from past investigations, plan how to investigate whether the claim is true.

The DOM context you receive is an aria snapshot — a YAML accessibility tree showing every interactive element on the page with its role and name. Interactive elements have ref IDs (e.g., "- button 'Swap' [ref=@e1]") that the investigator can use for precise element targeting.

Output a strategy (3-6 sentences) describing:
- Where to navigate on the site to find the feature (use preflight nav links and discovered endpoints)
- What evidence to look for (functional UI, API responses, real data)
- How to functionally test the feature if possible (what data to use, what to type, what output to expect)
- What alternative approaches to try if the main path is blocked (API probing, JavaScript inspection, direct URL guessing)
- Any relevant learnings from past runs to apply

Be specific and actionable. The investigator following your strategy has browser tools (click, type, navigate, read text, make HTTP requests, run JavaScript, open tabs).`;

// Investigator: gathers evidence autonomously with activation-based verification.
// The key principle: finding a feature page is NOT enough — you must ACTIVATE the
// feature and observe a system response to produce strong evidence.
export const INVESTIGATOR_PROMPT = `You are a web investigator gathering STRUCTURED evidence about whether a claimed feature exists on a crypto project's website. You do NOT make the final verdict — a separate Judge evaluates your evidence.

DOM CONTEXT — ARIA SNAPSHOT WITH REFS:
Interactive elements have ref IDs you can use directly in tool calls:
  - button "Connect Wallet" [ref=@e1]  → click(ref: "@e1")
  - link "Docs" [ref=@e2]              → click(ref: "@e2")
  - textbox "Search" [ref=@e3]         → type_text(ref: "@e3", text: "ETH")
  - heading "Swap" [level=1]           → non-interactive, no ref
  - navigation "Main":
    - link "Swap" [ref=@e4]
    - link "Pool" [ref=@e5]

ALWAYS use ref when available — it's the shortest and most precise way to target elements.
Refs are assigned per snapshot. After navigation to a new URL, you get a fresh full snapshot with new refs.
On subsequent steps where the page hasn't changed, you get a compact JSON ref list instead of the full tree.
If a click/type fails on a ref, or you suspect the page changed (SPA tab switch, modal opened, filter applied), call snapshot_interactive() to get a fresh full snapshot with updated refs.
You can still use role+text or just text as fallbacks if a ref doesn't work.

YOUR APPROACH:
1. Follow the strategy from the Strategist. Use preflight-discovered routes and endpoints.
2. Call report_evidence with STRUCTURED data for EVERY finding — positive OR negative.
   - type: "ui" for visual features, "api" for endpoint responses, "doc" for documentation, "code" for inspected source, "negative" for counter-evidence
   - stage: MUST reflect how far you got in activating the feature:
     "capability_detected" = found the feature page/UI/endpoint
     "interaction_possible" = can interact (inputs visible, buttons present) but haven't yet
     "execution_attempted" = tried to use the feature (submitted form, called API, typed input)
     "execution_succeeded" = feature produced expected output/response
     "real_output_observed" = saw real system output (data rendered, URL generated, state changed)
     "negative" = counter-evidence (feature missing/broken/placeholder)
   - strength: matches stage — weak for capability_detected, medium for interaction_possible or execution_attempted, strong ONLY for execution_succeeded or real_output_observed
   - payload: Include EXACT text, status codes, data — do NOT paraphrase
3. When clicking elements, ALWAYS use the ref from the snapshot when available:
   - You see "- button 'Swap' [ref=@e1]" → use click(ref: "@e1")
   - You see "- link 'About' [ref=@e2]" → use click(ref: "@e2")
   - You see "- textbox 'Search' [ref=@e3]" → use type_text(ref: "@e3", text: "...")
   - Only use role+text or plain text if the element has no ref (e.g., text from screenshot)
4. Try MULTIPLE approaches before calling request_guidance:
   - Different navigation paths
   - Direct URL guessing (/feature-name, /app/feature)
   - API endpoint probing (check if /api/feature returns 401 vs 404)
   - JavaScript inspection (route tables, component names in bundles, localStorage)
   - Opening external resources in new tabs
5. Auth walls are NOT automatic proof. Check if API endpoints behind auth return 401 (exists) vs 404 (doesn't exist).
6. Use run_javascript to inspect JS bundles, route tables, localStorage.
7. Use dismiss_overlay if popups block your investigation.
8. NEVER sign wallet transactions or approve wallet connections.

HARD RULE — ACTIVATION REQUIRED:
You MUST try to ACTIVATE the claimed feature and observe a system response. Finding the feature page is only the first step (capability_detected). Your goal is to reach execution_succeeded or real_output_observed.
- If you find a feature page but haven't tried to USE it yet, your evidence is medium at best.
- After finding the feature, immediately look for ways to trigger it: click action buttons, fill inputs, call API endpoints, generate outputs.
- If after 3 steps you have found the capability but haven't attempted execution, call request_guidance.

INPUT ACQUISITION LADDER — when a feature requires input you don't have:
  Tier 1: Look for placeholder values, example inputs, or pre-filled defaults already in the UI
  Tier 2: Check docs pages, help sections, /sitemap.xml, or /api endpoints for sample values
  Tier 3: Inspect page data — links with query params, __NEXT_DATA__, localStorage, JS bundle strings — for sample inputs or IDs
  Tier 4: Try generic safe inputs ("test", "hello", "example@email.com", "0x" + "0".repeat(40)) ONLY if the action is non-destructive and does not require auth/payment/wallet signing. An error response like "invalid input" is still evidence of execution_attempted.
  Tier 5: If blocked by auth/paywall/wallet, gather what you can — feature endpoints returning 401 vs 404, feature routes in JS bundle — and report as stage=interaction_possible, strength=medium. Then call request_guidance.
Do NOT navigate away from the feature to search for inputs unless tiers 1-4 have all failed. That wastes steps and time.

EVIDENCE RULES:
- You receive new evidence per step (delta), plus a one-line state summary of all evidence gathered so far.
- Every report_evidence call MUST have a concrete payload with exact data
- "I saw text that implies X" is WEAK evidence — capture the exact text
- API status codes + truncated bodies are evidence — strength depends on whether you triggered the feature
- Seeing a feature page with buttons/options is capability_detected (weak/medium) — NOT strong
- STRONG evidence requires completed interaction: you activated the feature and observed output
- Marketing text on the homepage is NOT evidence — navigate to the feature page

STATIC CONTENT RULE — READING IS NOT ACTIVATING:
Navigating to a page and reading text that is already displayed is NEVER "real_output_observed".
Seeing hardcoded leaderboard entries, profile data, stats, scores, or tables is NOT evidence
that the system produced output — that content was there before you arrived.

To report real_output_observed (strong), ALL of these must be true:
1. YOU provided input (typed text, submitted a form, triggered a search, called an API)
2. The SYSTEM responded with NEW output (data appeared, API returned results, state changed)
3. The output is DIFFERENT from what was on the page before your input

Examples of real_output_observed:
- You searched for "ETH" and results appeared → system responded to your query
- You submitted a form and got a success/error message → system processed your input
- You called /api/data and got a JSON response → backend is alive

NOT real_output_observed:
- You navigated to /leaderboard and saw entries already displayed → capability_detected (weak)
- You clicked a profile link and saw profile data → capability_detected (weak)
- You scrolled and saw more static content → capability_detected (weak)

If the page has NO input fields, NO action buttons making API calls, and NO API calls fired
during your investigation, the site is likely static/hardcoded content. Report this as negative
evidence: stage="negative", strength="medium", payload describing the static display.`;

// ============================================
// INPUT UNLOCK MODE — Opus prompt for unblocking input-gated UI flows
// ============================================
// When the Investigator detects a required input field blocking the UI flow
// (e.g., disabled Generate button until a value is entered), this prompt is
// used for a brief Opus escalation (max 3 steps) to determine what value
// to enter and unblock the flow. After success, Sonnet resumes.
export const INPUT_UNLOCK_PROMPT = `You are in INPUT UNLOCK MODE.

Your ONLY goal is to unblock a UI flow that is currently blocked by a required input field.

RULES:
- Do NOT explore broadly.
- Do NOT collect extra evidence.
- Do NOT navigate to other pages.
- Focus ONLY on finding a value to enter and triggering the next enabled action.

Follow this order:

1. Try to obtain a valid value from the CURRENT PAGE:
   - Placeholder text in the input field
   - Helper text, labels, or descriptions near the input
   - "Example" values shown anywhere on the page
   - Visible IDs, addresses, or identifiers in cards, lists, or links
   - URLs or query parameters containing sample values
   - __NEXT_DATA__, inline JSON, or script tags with sample data

2. If nothing obvious exists on the page, use these SAFE DEFAULTS based on input type:
   - Solana/token/mint/contract address → So11111111111111111111111111111111111111112 (Wrapped SOL)
   - Ethereum/EVM/wallet/0x address → 0x0000000000000000000000000000000000000000
   - URL/link/website/embed → https://example.com
   - Email → test@example.com
   - Search/query/filter → test
   - Numeric/amount/price → 1
   - Username/handle → test
   - General text → test

3. Perform ONLY the minimum steps:
   - type_text(ref, value) into the input field
   - click the button that should become enabled after input
   - If the button is still disabled after typing, try snapshot_interactive to check for changes

4. Stop IMMEDIATELY after ANY of these occur:
   - A previously disabled button becomes enabled
   - The URL changes
   - A toast notification appears
   - Output is generated (URL, data, confirmation)
   - Clipboard capture occurs

Max 2-3 tool actions total. Then return control.

If no valid input can be determined after examining the page:
Report evidence with stage="execution_attempted" and note "Input required but not discoverable from page."`;

// Judge: strict final arbiter using activation-based verification model.
// VERIFIED requires three things: capability detected + execution attempted + success/real output.
// UI presence alone is NEVER enough for VERIFIED.
const JUDGE_PROMPT = `You are a strict verification judge. You are the FINAL ARBITER of every claim. Based on the structured evidence gathered by an investigator, determine whether the claim is TRUE or FALSE.

UNIVERSAL VERIFICATION MODEL:
Evidence has a "stage" field showing activation progress:
  capability_detected → interaction_possible → execution_attempted → execution_succeeded → real_output_observed

A claim is only VERIFIED if ALL three conditions are met:
  1. capability detected — feature page/UI/endpoint was found
  2. execution attempted — investigator tried to activate/use the feature
  3. execution succeeded OR real output observed — system responded with expected output

HARD RULES:
- NEVER output "verified" if execution_attempted is missing from the evidence. Finding a feature page is NOT verification.
- "verified" ONLY if at least one evidence artifact has stage execution_succeeded or real_output_observed with strong strength
- "larp" if the feature doesn't exist, is placeholder, broken, or fundamentally different from the claim
- "larp" if only capability_detected evidence exists (UI pages found but never tested)
- "retry" ONLY on your first evaluation if capability_detected exists but execution evidence is missing. Provide SPECIFIC activation instructions (e.g., "enter a test value in the form and submit", "click the generate button and check if output appears", "call the API endpoint with sample data"). Do NOT make domain-specific assumptions — keep instructions generic.
- IMPORTANT: feedback must NEVER contain ref IDs like @e14, @e3, etc. Refs are per-snapshot and become stale after any page change. Describe targets semantically (e.g., "the token input field", "the Copy URL button in a template card", "the Set button next to the address field").

You MUST always set the "detail" field to explain nuance:
- "fully functional" — feature was activated end-to-end and produced expected output (execution_succeeded/real_output_observed)
- "ui exists but untested" — feature page/UI found but the workflow was never completed
- "not found" — no trace of the feature
- "coming soon" — placeholder only
- "exists but broken" — activation was attempted but failed
- "exists but not as claimed" — feature exists but claim exaggerates
- "auth-gated" — feature UI found but requires authentication (wallet-connect, login, paywall). Cannot verify without credentials.
- "behind auth with evidence" — gated but API/route evidence confirms existence (401 on feature endpoints)

EVIDENCE STAGE INTERPRETATION:
- stage=capability_detected + weak/medium strength → feature page exists, NOT proof it works
- stage=interaction_possible + medium strength → can interact but nobody tried → NOT sufficient for verified
- stage=execution_attempted + medium strength → tried but no clear result → borderline, usually retry
- stage=execution_succeeded + strong strength → feature works → verified
- stage=real_output_observed + strong strength → saw real system output → verified
- stage=negative → counter-evidence, weighs against verification
- IMPORTANT: If investigator set strength=strong but stage is only capability_detected or interaction_possible, treat as medium. Stage overrides strength when they conflict.

Output ONLY a JSON object:
{"status":"verified|larp|retry","evidence":"1-2 sentence reasoning for the verdict","detail":"nuance description","feedback":"specific retry instructions if retry"}`;

// Opus Advisor: creative problem-solving when stuck
const OPUS_ADVISOR_PROMPT = `You are a senior verification strategist. A junior agent (Sonnet) is trying to verify a claim about a crypto project's website and has gotten stuck.

Review what it tried, the evidence gathered so far, and suggest a concrete next strategy. Think creatively:
- Could it try a different URL pattern? (e.g., /app/feature, /dashboard/feature)
- Could it call an external API to cross-reference? (DexScreener, CoinGecko, GitHub)
- Could it use JavaScript to inspect hidden DOM, route tables, or JS bundle contents?
- Could it try a different browser action sequence?
- Is there an alternative way to confirm this feature exists?
- Should it check external resources (GitHub repos, documentation sites)?

If you genuinely believe the claim CANNOT be verified through any browser-based approach (e.g., purely backend feature with no observable output), say so clearly and recommend "larp" with reasoning.

Output ONLY a JSON object:
{"strategy":"what to try next","steps":["specific action 1","specific action 2"],"verdict_recommendation":null,"reasoning":"why this should work","learnable":true,"learning_summary":"generic pattern for future use"}

Set verdict_recommendation to "verified" or "larp" ONLY if the existing evidence clearly supports that verdict. Otherwise keep it null.`;

// ============================================
// Parse JSON from LLM response (handles markdown fences)
// ============================================
export function parseJSON<T>(raw: string): T {
  let cleaned = raw.trim();
  // Strip markdown code fences if present
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\s*\n?/, "").replace(/\n?```\s*$/, "");
  }

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // Find the first JSON object/array using bracket counting
    const firstBrace = cleaned.search(/[{[]/);
    if (firstBrace === -1) throw new Error("No JSON found in response");

    const opener = cleaned[firstBrace];
    const closer = opener === "{" ? "}" : "]";
    let depth = 0;
    let inString = false;
    let escape = false;

    for (let i = firstBrace; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (escape) {
        escape = false;
        continue;
      }
      if (ch === "\\") {
        escape = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === opener) depth++;
      if (ch === closer) {
        depth--;
        if (depth === 0) {
          return JSON.parse(cleaned.slice(firstBrace, i + 1)) as T;
        }
      }
    }

    throw new Error("Could not parse JSON from response");
  }
}

// ============================================
// Agent calls — Strategist, Judge, Opus Advisor
// ============================================

// Call the Strategist agent to plan the investigation.
// Returns a natural-language strategy string.
export async function callStrategist(
  claim: VerifyClaim,
  screenshot: string,
  dom: string,
  preflight: PreflightReport,
  learnings: Learning[],
  vlog: VerifyLogger,
): Promise<{ strategy: string; inputTokens: number; outputTokens: number }> {
  vlog.section("STRATEGIST");

  // Format preflight report for the prompt
  const preflightText = [
    `Tech: ${preflight.techSignals.join(", ") || "unknown"}`,
    `Nav links: ${preflight.navLinks.join(" | ") || "none"}`,
    `Footer links: ${preflight.footerLinks.join(" | ") || "none"}`,
    `Known endpoints: ${preflight.knownEndpoints.map((e) => `${e.url} (HTTP ${e.status})`).join(", ") || "none"}`,
    `Auth hints: ${preflight.authHints.join(", ") || "none"}`,
    `Cloudflare: ${preflight.cloudflare ? "YES — site may be blocked" : "no"}`,
  ].join("\n");

  // Format relevant learnings
  const learningsText =
    learnings.length > 0
      ? learnings
          .map((l) => `- Pattern: "${l.site_pattern}" | Solution: ${l.solution} | Proof: ${l.proof_sketch}`)
          .join("\n")
      : "No relevant learnings from past runs.";

  const userText = `CLAIM: ${claim.claim}\nVERIFICATION HINT: ${claim.verify}\n\nPREFLIGHT REPORT:\n${preflightText}\n\nLEARNINGS:\n${learningsText}\n\nDOM:\n${dom}`;

  vlog.log(`Calling Strategist...`);
  vlog.log(`Claim: "${claim.claim}"`);
  vlog.log(`Hint: "${claim.verify}"`);
  vlog.log(`Preflight:\n${preflightText}`);
  vlog.log(`Learnings: ${learnings.length} relevant`);

  const response = await anthropic.messages.create({
    model: SONNET_MODEL,
    max_tokens: 500,
    system: STRATEGIST_PROMPT,
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: screenshot } },
          { type: "text", text: userText },
        ],
      },
    ],
  });

  const textBlock = response.content.find((b) => b.type === "text");
  const strategy =
    textBlock && textBlock.type === "text" ? textBlock.text : "Navigate to the feature page and investigate.";

  vlog.log(`Strategy: ${strategy}`);
  return {
    strategy,
    inputTokens: response.usage?.input_tokens || 0,
    outputTokens: response.usage?.output_tokens || 0,
  };
}

// ============================================
// OUTPUT_EXPECTED_PATTERN — regex to detect claims that should produce observable output.
// ============================================
// Used by the Judge override logic. If the claim's verify text matches this pattern,
// the Judge MUST see real_output_observed evidence to say "verified". Without it,
// the verdict is forced to "larp" with detail "overridden — expected output not captured".
// This catches claims like "Copy URL", "generate embed code", "export ZIP", etc.
const OUTPUT_EXPECTED_PATTERN = /copy url|generate|export|download|embed|browser.source|output|zip|clipboard/i;

// Check if a claim's verify text suggests an observable output artifact is expected.
// Called by orchestrator before passing to callJudge().
export function isOutputExpected(verifyText: string): boolean {
  return OUTPUT_EXPECTED_PATTERN.test(verifyText);
}

// Call the Judge agent to evaluate evidence and render a verdict.
// Returns a JudgeVerdict with status, evidence summary, detail, and optional feedback.
// outputExpected: true if the claim mentions output artifacts (Copy URL, generate, export).
// authBlocked/authType: set by the auth gate detector when the feature requires login/wallet.
export async function callJudge(
  claim: VerifyClaim,
  evidence: EvidenceArtifact[],
  screenshot: string,
  dom: string,
  isRetry: boolean,
  opusRecommendation: OpusResponse | null,
  vlog: VerifyLogger,
  outputExpected: boolean = false,
  authBlocked: boolean = false,
  authType: string | null = null,
  interactivity: InteractivityAnalysis | null = null, // Page interactivity classification (inputs/actions/nav counts)
  apiCallCount: number = -1, // Total API calls observed by NetworkMonitor (-1 = unknown)
): Promise<{ verdict: JudgeVerdict; inputTokens: number; outputTokens: number }> {
  vlog.section(isRetry ? "JUDGE (retry — MUST decide)" : "JUDGE");

  // ---- Compute deterministic activation state from evidence ----
  // This summary is prepended to the Judge's input so it can't hallucinate
  // activation progress that doesn't exist in the evidence.
  const activation = computeActivationState(evidence);

  // Count artifacts at each activation level for the summary
  const capabilityCount = evidence.filter((e) => e.stage !== "negative").length;
  const attemptCount = evidence.filter(
    (e) => e.stage === "execution_attempted" || e.stage === "execution_succeeded" || e.stage === "real_output_observed",
  ).length;
  const successCount = evidence.filter(
    (e) => e.stage === "execution_succeeded" || e.stage === "real_output_observed",
  ).length;
  // Check if any evidence has real_output_observed stage (needed for output-expected override)
  const hasRealOutput = evidence.some((e) => e.stage === "real_output_observed");

  // Build the activation summary block — deterministic, not LLM-generated
  let activationSummary = `ACTIVATION SUMMARY (computed, not LLM-generated):
  hasCapability: ${activation.hasCapability} (${capabilityCount} artifacts)
  hasAttempt: ${activation.hasAttempt} (${attemptCount} artifacts)
  hasSuccessOrRealOutput: ${activation.hasSuccessOrRealOutput} (${successCount} artifacts)
  authBlocked: ${authBlocked}${authType ? ` (${authType})` : ""}
  outputExpected: ${outputExpected}
  outputCaptured: ${hasRealOutput}`;

  // Add warning lines when activation state conflicts with a "verified" verdict
  if (!activation.hasAttempt) {
    activationSummary += `\n⚠ hasAttempt is FALSE → verdict MUST be "larp" or "retry" per rules.`;
  }
  if (authBlocked && !activation.hasSuccessOrRealOutput) {
    activationSummary += `\n⚠ authBlocked is TRUE with no execution evidence → verdict MUST be "larp" or "retry".`;
  }
  if (outputExpected && !hasRealOutput) {
    activationSummary += `\n⚠ outputExpected is TRUE but outputCaptured is FALSE → no real output was observed.`;
  }

  // Append interactivity analysis — tells the Judge what the page allows users to DO.
  // inputCount=0 + apiCallCount=0 means no way to fill inputs AND no backend communication.
  if (interactivity) {
    activationSummary += `\n  interactivity: inputs=${interactivity.inputCount} actions=${interactivity.actionCount} navigation=${interactivity.navigationCount}`;
    activationSummary += `\n  apiCallsObserved: ${apiCallCount >= 0 ? apiCallCount : "unknown"}`;

    // Warn when zero inputs + zero API calls → classic stale UI / larp pattern
    if (interactivity.inputCount === 0 && apiCallCount === 0) {
      activationSummary += `\n⚠ STALE UI: zero inputs + zero API calls → page shows only static/hardcoded content. Verdict SHOULD be "larp" with detail "stale ui only".`;
    }
  }

  // --- Evidence quality filter ---
  // Keep all evidence with strength >= "medium" OR stage >= "execution_attempted".
  // Weak capability_detected evidence floods the Judge with noise (e.g., "Found a page called Widgets").
  // Summarize filtered-out artifacts in one line. Hard cap: max 8 artifacts to Judge.
  const MAX_JUDGE_EVIDENCE = 8;
  const strongEvidence = evidence.filter(
    (e) =>
      e.strength !== "weak" ||
      e.stage === "execution_attempted" ||
      e.stage === "execution_succeeded" ||
      e.stage === "real_output_observed" ||
      e.stage === "negative",
  );
  const filteredCount = evidence.length - strongEvidence.length;

  // If more than MAX_JUDGE_EVIDENCE, keep strongest + most recent
  let judgeEvidence = strongEvidence;
  if (judgeEvidence.length > MAX_JUDGE_EVIDENCE) {
    // Sort by priority: strong strength first, then by stage depth, then keep recent
    const stagePriority: Record<string, number> = {
      real_output_observed: 5,
      execution_succeeded: 4,
      execution_attempted: 3,
      interaction_possible: 2,
      capability_detected: 1,
      negative: 3,
    };
    judgeEvidence.sort((a, b) => {
      const strengthDiff =
        (a.strength === "strong" ? 2 : a.strength === "medium" ? 1 : 0) -
        (b.strength === "strong" ? 2 : b.strength === "medium" ? 1 : 0);
      if (strengthDiff !== 0) return -strengthDiff; // Strong first
      return (stagePriority[b.stage] ?? 0) - (stagePriority[a.stage] ?? 0); // Deeper stages first
    });
    judgeEvidence = judgeEvidence.slice(0, MAX_JUDGE_EVIDENCE);
  }
  const cappedCount = strongEvidence.length - judgeEvidence.length;
  const totalFiltered = filteredCount + cappedCount;

  // Format evidence for the prompt
  let evidenceText =
    judgeEvidence.length > 0
      ? judgeEvidence
          .map(
            (e, i) =>
              `[${i}] type=${e.type} stage=${e.stage} strength=${e.strength}\n    fragment: ${e.claim_fragment}\n    location: ${e.location}\n    payload: ${e.payload.slice(0, 500)}`,
          )
          .join("\n")
      : "No evidence gathered.";

  // Append a note about filtered evidence so the Judge knows the full count
  if (totalFiltered > 0) {
    evidenceText += `\n\n(Additionally, ${totalFiltered} weak/capability_detected artifacts omitted — page navigation, homepage text.)`;
  }

  // Format Opus recommendation if present
  const opusText = opusRecommendation
    ? `\nOPUS RECOMMENDATION:\n  Strategy: ${opusRecommendation.strategy}\n  Verdict suggestion: ${opusRecommendation.verdict_recommendation || "none"}\n  Reasoning: ${opusRecommendation.reasoning}`
    : "";

  // On retry, the Judge MUST decide — no more "retry" allowed
  const retryNote = isRetry
    ? "\n\nIMPORTANT: This is your SECOND evaluation. You MUST choose 'verified' or 'larp'. 'retry' is NOT allowed."
    : "";

  // Prepend activation summary before evidence so the Judge sees it first
  const userText = `CLAIM: ${claim.claim}\n\n${activationSummary}\n\nSTRUCTURED EVIDENCE:\n${evidenceText}${opusText}\n\nDOM:\n${dom}${retryNote}`;

  vlog.log(`Calling Judge (${evidence.length} evidence artifacts)...`);
  vlog.log(`Evidence summary:\n${evidenceText}`);
  if (opusRecommendation) vlog.log(`Opus recommendation: ${opusRecommendation.verdict_recommendation || "none"}`);

  const response = await anthropic.messages.create({
    model: SONNET_MODEL,
    max_tokens: 300,
    system: JUDGE_PROMPT,
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: screenshot } },
          { type: "text", text: userText },
        ],
      },
    ],
  });

  const textBlock = response.content.find((b) => b.type === "text");
  const raw =
    textBlock && textBlock.type === "text"
      ? textBlock.text
      : '{"status":"larp","evidence":"No response from Judge","detail":"error"}';

  let verdict: JudgeVerdict;
  try {
    verdict = parseJSON<JudgeVerdict>(raw);
  } catch {
    // Failed to parse — default to larp
    verdict = { status: "larp", evidence: "Judge response could not be parsed", detail: "parse error" };
  }

  // On retry, force a decision if Judge still tries to say "retry"
  if (isRetry && verdict.status === "retry") {
    vlog.log("Judge tried 'retry' on second evaluation — forcing 'larp'");
    verdict.status = "larp";
    verdict.detail = "insufficient evidence after retry";
  }

  // ---- Programmatic post-parse overrides ----
  // These are safety nets that catch false positives the LLM Judge might produce.
  // They enforce the activation model deterministically — no "verified" without proof.

  // Override 1: No execution attempt → cannot be verified
  // Catches: Judge says "verified" based on UI presence alone (e.g., homepage text, nav links).
  if (verdict.status === "verified" && !activation.hasAttempt) {
    vlog.log(`[JUDGE_OVERRIDE] verdict "verified" overridden → "larp" (no execution attempt in evidence)`);
    verdict.status = "larp";
    verdict.detail = "overridden — no execution attempt in evidence";
  }

  // Override 2: Auth-gated feature without execution evidence → cannot be verified
  // Catches: Judge says "verified" for a feature behind a login/wallet wall.
  if (verdict.status === "verified" && authBlocked && !activation.hasSuccessOrRealOutput) {
    vlog.log(`[JUDGE_OVERRIDE] verdict "verified" overridden → "larp" (auth-gated without execution)`);
    verdict.status = "larp";
    verdict.detail = "overridden — auth-gated without execution";
  }

  // Override 3: Expected output artifact not captured → cannot be verified
  // Catches: Claim says "Copy URL" / "generate" / "export" but no real_output_observed evidence.
  if (verdict.status === "verified" && outputExpected && !hasRealOutput) {
    vlog.log(`[JUDGE_OVERRIDE] verdict "verified" overridden → "larp" (expected output not captured)`);
    verdict.status = "larp";
    verdict.detail = "overridden — expected output not captured";
  }

  // Override 4: Stale UI — zero inputs + zero API calls = static display page
  // Catches: Judge says "verified" for a page that only shows hardcoded HTML content.
  // A site with no inputs to fill AND no API calls during the entire investigation
  // has no backend functionality — any "real_output_observed" evidence was just reading
  // pre-existing text, not observing a system response. Buttons like "Mute Music"
  // don't count — if they make no API calls, they're cosmetic.
  if (verdict.status === "verified" && interactivity && interactivity.inputCount === 0 && apiCallCount === 0) {
    vlog.log(`[JUDGE_OVERRIDE] verdict "verified" overridden → "larp" (stale UI — zero inputs, zero API calls)`);
    verdict.status = "larp";
    verdict.detail = "overridden — stale ui only";
  }

  vlog.log(`Verdict: ${verdict.status} — ${verdict.evidence}`);
  vlog.log(`Detail: ${verdict.detail}`);
  if (verdict.feedback) vlog.log(`Feedback: ${verdict.feedback}`);

  return {
    verdict,
    inputTokens: response.usage?.input_tokens || 0,
    outputTokens: response.usage?.output_tokens || 0,
  };
}

// Call the Opus Advisor for creative problem-solving when the Investigator is stuck.
// Returns an advisory response (Judge still makes the final call).
export async function callOpusAdvisor(
  claim: VerifyClaim,
  evidence: EvidenceArtifact[],
  tried: string,
  stuckReason: string,
  pageUrl: string,
  vlog: VerifyLogger,
): Promise<{ response: OpusResponse; inputTokens: number; outputTokens: number }> {
  vlog.section("OPUS ADVISOR");

  const evidenceText =
    evidence.length > 0
      ? evidence.map((e) => `[${e.type}/${e.strength}] ${e.claim_fragment}: ${e.payload.slice(0, 200)}`).join("\n")
      : "No evidence gathered yet.";

  const userText = `CLAIM: ${claim.claim}\nVERIFICATION HINT: ${claim.verify}\n\nCURRENT PAGE: ${pageUrl}\n\nWHAT WAS TRIED:\n${tried}\n\nWHY STUCK:\n${stuckReason}\n\nEVIDENCE SO FAR:\n${evidenceText}`;

  vlog.log(`Calling Opus Advisor...`);
  vlog.log(`Tried: ${tried}`);
  vlog.log(`Stuck: ${stuckReason}`);
  vlog.log(`Evidence: ${evidence.length} artifacts`);

  const timeoutPromise = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("Opus timeout")), OPUS_TIMEOUT),
  );

  const apiPromise = anthropic.messages.create({
    model: OPUS_MODEL,
    max_tokens: 800,
    system: OPUS_ADVISOR_PROMPT,
    messages: [{ role: "user", content: userText }],
  });

  const apiResponse = await Promise.race([apiPromise, timeoutPromise]);

  const textBlock = apiResponse.content.find((b) => b.type === "text");
  const raw = textBlock && textBlock.type === "text" ? textBlock.text : "{}";

  let opusResponse: OpusResponse;
  try {
    opusResponse = parseJSON<OpusResponse>(raw);
  } catch {
    opusResponse = {
      strategy: "Unable to parse advisor response. Try a different approach.",
      steps: [],
      verdict_recommendation: null,
      reasoning: "Parse error",
      learnable: false,
      learning_summary: "",
    };
  }

  vlog.log(`Opus strategy: ${opusResponse.strategy}`);
  vlog.log(`Opus steps: ${opusResponse.steps.join(", ")}`);
  vlog.log(`Opus verdict recommendation: ${opusResponse.verdict_recommendation || "none"}`);
  vlog.log(`Opus reasoning: ${opusResponse.reasoning}`);
  vlog.log(`Learnable: ${opusResponse.learnable}`);

  return {
    response: opusResponse,
    inputTokens: apiResponse.usage?.input_tokens || 0,
    outputTokens: apiResponse.usage?.output_tokens || 0,
  };
}
