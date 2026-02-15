// ============================================
// agents.ts — Strategist, Judge, and Opus Advisor agent calls
// ============================================
// Contains system prompts for each agent role and the functions that
// call the Anthropic API for each agent. Also includes parseJSON helper.

// Anthropic SDK for calling Claude
import Anthropic from "@anthropic-ai/sdk";

// Config constants
import { anthropic, SONNET_MODEL, OPUS_MODEL, OPUS_TIMEOUT } from "./config";

// Internal types
import {
  EvidenceArtifact,
  PreflightReport,
  Learning,
  OpusResponse,
  JudgeVerdict,
  ClaimStatus,
  VerifyClaim,
} from "./types";

// Logger for debug output
import { VerifyLogger } from "./logger";

// ============================================
// System prompts for each agent
// ============================================

// Strategist: plans the investigation
const STRATEGIST_PROMPT = `You are a verification strategist for a crypto project larp detector. Given a claim about a crypto project, a preflight analysis of their website, and learnings from past investigations, plan how to investigate whether the claim is true.

The DOM context you receive is an aria snapshot — a YAML accessibility tree showing every interactive element on the page with its role and name (e.g., "- button 'Swap'", "- link 'Docs'", "- textbox 'Search'").

Output a strategy (3-6 sentences) describing:
- Where to navigate on the site to find the feature (use preflight nav links and discovered endpoints)
- What evidence to look for (functional UI, API responses, real data)
- How to functionally test the feature if possible (what data to use, what to type, what output to expect)
- What alternative approaches to try if the main path is blocked (API probing, JavaScript inspection, direct URL guessing)
- Any relevant learnings from past runs to apply

Be specific and actionable. The investigator following your strategy has browser tools (click, type, navigate, read text, make HTTP requests, run JavaScript, open tabs).`;

// Investigator: gathers evidence autonomously
export const INVESTIGATOR_PROMPT = `You are a web investigator gathering STRUCTURED evidence about whether a claimed feature exists on a crypto project's website. You do NOT make the final verdict — a separate Judge evaluates your evidence.

DOM CONTEXT — ARIA SNAPSHOT:
The DOM you receive is an accessibility tree in YAML format. Each line shows an element's role and accessible name:
  - button "Connect Wallet"     → click(role: "button", text: "Connect Wallet")
  - link "Docs"                 → click(role: "link", text: "Docs")
  - heading "Swap" [level=1]    → this is an h1 heading
  - textbox "Search tokens"     → type_text(role: "textbox", field: "Search tokens", text: "ETH")
  - navigation "Main":          → contains child links/buttons
    - link "Swap"
    - link "Pool"
Indentation shows parent-child nesting. Use the role and name from the snapshot when calling click() and type_text() for precise targeting.

YOUR APPROACH:
1. Follow the strategy from the Strategist. Use preflight-discovered routes and endpoints.
2. Call report_evidence with STRUCTURED data for EVERY finding — positive OR negative.
   - type: "ui" for visual features, "api" for endpoint responses, "doc" for documentation, "code" for inspected source, "negative" for counter-evidence
   - strength: "strong" if functional and working, "medium" if exists but not fully testable, "weak" if only mentioned in marketing
   - payload: Include EXACT text, status codes, data — do NOT paraphrase
3. When clicking elements, ALWAYS provide the role parameter from the aria snapshot when available:
   - You see "- button 'Swap'" → use click(role: "button", text: "Swap")
   - You see "- link 'About'" → use click(role: "link", text: "About")
   - Only omit role if the element is not in the snapshot (e.g., clicking text you see in the screenshot)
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

EVIDENCE RULES:
- Every report_evidence call MUST have a concrete payload with exact data
- "I saw text that implies X" is WEAK evidence — capture the exact text
- API status codes + truncated bodies are STRONG evidence
- Working UI with real data is STRONG evidence
- Marketing text on the homepage is NOT evidence — navigate to the feature page`;

// Judge: strict final arbiter
const JUDGE_PROMPT = `You are a strict verification judge. You are the FINAL ARBITER of every claim. Based on the structured evidence gathered by an investigator, determine whether the claim is TRUE or FALSE.

RULES:
- "verified" ONLY if the claim's KEY FUNCTIONAL REQUIREMENT is confirmed with strong or medium evidence
- "unverified" if the feature doesn't exist, is placeholder, broken, or fundamentally different from the claim
- "retry" ONLY on your first evaluation if evidence is insufficient. Provide SPECIFIC feedback for the investigator (e.g. "Check if /api/database returns 401 or 404", "Navigate to the Swap page and look for token input fields")

You MUST always set the "detail" field to explain nuance:
- "fully functional" — feature works as claimed
- "not found" — no trace of the feature
- "coming soon" — placeholder only
- "exists but broken" — UI present but non-functional
- "exists but not as claimed" — feature exists but claim exaggerates
- "behind auth with evidence" — gated but API/route evidence confirms existence

EVIDENCE STRENGTH:
- Strong evidence (API 200 + real data, working UI, completed workflow) → high confidence
- Medium evidence (auth wall + 401 on feature endpoints, feature-specific routes in JS bundle) → moderate confidence
- Weak evidence (marketing text, nav links without feature page) → NOT sufficient alone

Output ONLY a JSON object:
{"status":"verified|unverified|retry","evidence":"concise summary under 150 chars","detail":"nuance description","feedback":"specific retry instructions if retry"}`;

// Opus Advisor: creative problem-solving when stuck
const OPUS_ADVISOR_PROMPT = `You are a senior verification strategist. A junior agent (Sonnet) is trying to verify a claim about a crypto project's website and has gotten stuck.

Review what it tried, the evidence gathered so far, and suggest a concrete next strategy. Think creatively:
- Could it try a different URL pattern? (e.g., /app/feature, /dashboard/feature)
- Could it call an external API to cross-reference? (DexScreener, CoinGecko, GitHub)
- Could it use JavaScript to inspect hidden DOM, route tables, or JS bundle contents?
- Could it try a different browser action sequence?
- Is there an alternative way to confirm this feature exists?
- Should it check external resources (GitHub repos, documentation sites)?

If you genuinely believe the claim CANNOT be verified through any browser-based approach (e.g., purely backend feature with no observable output), say so clearly and recommend "unverified" with reasoning.

Output ONLY a JSON object:
{"strategy":"what to try next","steps":["specific action 1","specific action 2"],"verdict_recommendation":null,"reasoning":"why this should work","learnable":true,"learning_summary":"generic pattern for future use"}

Set verdict_recommendation to "verified" or "unverified" ONLY if the existing evidence clearly supports that verdict. Otherwise keep it null.`;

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

// Call the Judge agent to evaluate evidence and render a verdict.
// Returns a JudgeVerdict with status, evidence summary, detail, and optional feedback.
export async function callJudge(
  claim: VerifyClaim,
  evidence: EvidenceArtifact[],
  screenshot: string,
  dom: string,
  isRetry: boolean,
  opusRecommendation: OpusResponse | null,
  vlog: VerifyLogger,
): Promise<{ verdict: JudgeVerdict; inputTokens: number; outputTokens: number }> {
  vlog.section(isRetry ? "JUDGE (retry — MUST decide)" : "JUDGE");

  // Format evidence for the prompt
  const evidenceText =
    evidence.length > 0
      ? evidence
          .map(
            (e, i) =>
              `[${i}] type=${e.type} strength=${e.strength}\n    fragment: ${e.claim_fragment}\n    location: ${e.location}\n    payload: ${e.payload.slice(0, 500)}`,
          )
          .join("\n")
      : "No evidence gathered.";

  // Format Opus recommendation if present
  const opusText = opusRecommendation
    ? `\nOPUS RECOMMENDATION:\n  Strategy: ${opusRecommendation.strategy}\n  Verdict suggestion: ${opusRecommendation.verdict_recommendation || "none"}\n  Reasoning: ${opusRecommendation.reasoning}`
    : "";

  // On retry, the Judge MUST decide — no more "retry" allowed
  const retryNote = isRetry
    ? "\n\nIMPORTANT: This is your SECOND evaluation. You MUST choose 'verified' or 'unverified'. 'retry' is NOT allowed."
    : "";

  const userText = `CLAIM: ${claim.claim}\n\nSTRUCTURED EVIDENCE:\n${evidenceText}${opusText}\n\nDOM:\n${dom}${retryNote}`;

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
      : '{"status":"unverified","evidence":"No response from Judge","detail":"error"}';

  let verdict: JudgeVerdict;
  try {
    verdict = parseJSON<JudgeVerdict>(raw);
  } catch {
    // Failed to parse — default to unverified
    verdict = { status: "unverified", evidence: "Judge response could not be parsed", detail: "parse error" };
  }

  // On retry, force a decision if Judge still tries to say "retry"
  if (isRetry && verdict.status === "retry") {
    vlog.log("Judge tried 'retry' on second evaluation — forcing 'unverified'");
    verdict.status = "unverified";
    verdict.detail = "insufficient evidence after retry";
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
