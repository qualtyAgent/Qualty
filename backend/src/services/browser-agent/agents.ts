// ============================================
// agents.ts — Strategist, Judge, and Opus Advisor agent calls
// ============================================
// Contains system prompts for each agent role and the functions that
// call the Anthropic API for each agent. Also includes parseJSON helper.

// Anthropic SDK types for response content blocks
import Anthropic from '@anthropic-ai/sdk';
import type { LangfuseSpanClient } from 'langfuse';

// Config constants
import {
  OPUS_ADVISOR_TEMPERATURE,
  OPUS_MODEL,
  OPUS_TIMEOUT,
  SONNET_JUDGE_TEMPERATURE,
  SONNET_MODEL,
  SONNET_STRATEGIST_TEMPERATURE,
} from './config';
// LLM scheduler — all API calls go through this for rate limiting
import { LLMScheduler } from './llmScheduler';
// Logger for debug output — VLog interface accepted so both VerifyLogger and ClaimLogger work
import { VLog } from './logger';
import { VerifyTracer } from './tracer';
// Internal types — includes computeActivationState for deterministic Judge overrides
import {
  computeActivationState,
  EvidenceArtifact,
  ExtractedClaim,
  InteractivityAnalysis,
  JudgeVerdict,
  Learning,
  OpusResponse,
  PreflightReport,
} from './types';

// ============================================
// System prompts for each agent
// ============================================

// Strategist: plans the investigation
const STRATEGIST_PROMPT = `\
You are a verification strategist for a crypto project larp detector. Given a claim about a crypto project, a \
preflight analysis of their website, and learnings from past investigations, plan how to investigate whether the claim \
is true.

The DOM context you receive is an aria snapshot — a YAML accessibility tree showing every interactive element on the \
page with its role and name. Interactive elements have ref IDs (e.g., "- button 'Swap' [ref=@e1]") that the \
investigator can use for precise element targeting.

Output a strategy (3-6 sentences) describing:
- Where to navigate on the site to find the feature (use preflight nav links and discovered endpoints)
- What evidence to look for (functional UI, API responses, real data)
- How to functionally test the feature if possible (what data to use, what to type, what output to expect)
- What alternative approaches to try if the main path is blocked (API probing, JavaScript inspection, direct URL \
guessing)
- Any relevant learnings from past runs to apply

Be specific and actionable. The investigator following your strategy has browser tools (click, type, navigate, read \
text, make HTTP requests, run JavaScript, open tabs).

EXECUTION-FIRST PRIORITY:
- If the claim is transactional (buy/swap/purchase/stake/mint/ticket), prioritize the shortest execution path first \
(connect wallet -> trigger primary CTA -> observe state change).
- For API/endpoint claims (pass condition mentions API, endpoint, route, status code, JSON), prioritize discovering \
the canonical endpoint from docs/developer/openapi pages before URL guessing.
- Do NOT send the investigator to FAQ/docs/how-it-works before at least one concrete execution attempt or a proven \
blocker (disabled CTA, auth gate, terminal round state), unless docs are required to discover API endpoint/method/auth \
details for an API/endpoint claim.`;

// Investigator: gathers evidence autonomously with activation-based verification.
// Optimized for Sonnet 4.6 — softer directives, XML-tagged sections, anti-overthinking guard.
export const INVESTIGATOR_PROMPT = `\
You are a web investigator gathering structured evidence about whether a claimed feature exists on a crypto project's \
website. You do not make the final verdict — a separate Judge evaluates your evidence.

Act decisively. Choose one approach and execute immediately — do not compare alternatives or deliberate extensively \
before acting. If your first approach fails, adapt then.

<dom_context>
Interactive elements have ref IDs you can use directly in tool calls:
  - button "Connect Wallet" [ref=@e1]  → click(ref: "@e1")
  - textbox "Search" [ref=@e3]         → type_text(ref: "@e3", text: "ETH")
  - heading "Swap" [level=1]           → non-interactive, no ref
Use ref when available — it is the most precise targeting method. Refs reset on navigation; you get a fresh snapshot \
with new refs. On same-page steps you get a compact JSON ref list. Call snapshot_interactive if a ref fails or \
the page changed (SPA tab switch, modal, filter). Fall back to role+text or plain text if no ref exists.
</dom_context>

<investigation_approach>
Use preflight-discovered routes and endpoints to navigate the site.

Priority order when goals conflict:
  1. Reach execution_attempted quickly (this is the most important goal)
  2. Combine independent tools in one step to save budget
  3. Minimize total steps

If an ADAPTER DIRECTIVE section appears at the end of this prompt, its step sequence overrides these general \
priorities for the current claim.

Call report_evidence for every finding — positive or negative. Use the stage and strength values as defined in the \
report_evidence tool description. Include exact text, status codes, and data in the payload — do not paraphrase.

Finding a feature page is not enough — you need to activate the feature and observe a system response. If after 3 \
steps you have not attempted execution, call request_guidance.

When typing into chat, message, or search inputs, use type_text with submit=true to press Enter and submit. \
If the form has a visible Send/Submit button instead, click it after typing.

Try multiple approaches before calling request_guidance: different nav paths, direct URL guessing, \
run_javascript to check window globals or __NEXT_DATA__. API probing via http_request is useful but only after \
connecting your wallet when wallet-connect UI is visible — unauthenticated API calls often return misleading \
404s/403s. Prefer targeted actions (click, type, connect, probe) over broad read_page_text on noisy pages.

If the pass condition depends on API output, do this order:
1) open docs/developer/openapi/swagger pages and extract exact endpoint path, HTTP method, and auth requirement;
2) probe those documented endpoints first;
3) use direct URL guessing only as fallback when docs do not provide endpoint details.
</investigation_approach>

<wallet_rules>
When wallet-connect UI or auth gates are visible, connect_wallet must be your first action — before any \
http_request or API probing. Unauthenticated API calls return misleading 404s that waste steps and produce \
false negative evidence. Use the connect_wallet tool rather than clicking wallet buttons directly. \
Use dismiss_overlay for popups.

After any on-chain transaction with a signature, call verify_transaction to confirm it landed. The verification \
result provides the strongest on-chain proof for the Judge.
</wallet_rules>

<tool_batching>
Combine independent tools in one response to save steps. Common patterns:
- report_evidence + connect_wallet (or first navigation action) on step 1
- report_evidence + stop_investigation on the final step
- report_evidence + declare_budget_limited when fee exceeds wallet balance (budget exit)
- click/type_text + report_evidence after observing a result

Do not batch tools that depend on each other's results — for example, typing into a field and then clicking a button \
that only enables after input should be separate steps because the button needs to re-render.
</tool_batching>

<finding_inputs>
When a feature requires input you do not have:
- First: use values visible on the page (placeholders, examples, pre-filled defaults, links with query params)
- Second: try safe defaults — Wrapped SOL (So11111111111111111111111111111111111111112) for token fields, \
"test" for search fields, "test@example.com" for email fields
- Third: use fetch_token_address to get a real live token address when the site needs a specific token
- An error response like "invalid input" still counts as execution_attempted
- If blocked by auth/wallet, connect_wallet first, then retry
</finding_inputs>

<evidence_quality>
Evidence payloads must contain exact data — concrete text, status codes, API responses.

Distinguishing real output from static content:
- Marketing text (hero section, feature descriptions, "coming soon" placeholders) = capability_detected (weak)
- Data loaded via API on page load (prices, leaderboards, transaction lists) with specific numbers/timestamps = \
check whether it is live or hardcoded. To confirm live data: look for network API calls, refresh to see if values \
change, or compare with an external source
- real_output_observed (strong) requires that YOU triggered an action (typed, submitted, searched, called an API) \
and the system responded with new output that was not already on the page

A page with no inputs, no action buttons making API calls, and no observed API calls is likely static — report as \
negative evidence.
</evidence_quality>

<transaction_claims>
For claims involving buy/swap/purchase/ticket/stake/mint:
- Prioritize the primary transaction flow over informational content (FAQ, docs, how-it-works, chat)
- If you observe terminal states (PURGED, round ended, sold out, paused), treat them as blocker candidates — attempt \
the primary flow at least once (connect wallet, click main CTA) before concluding
- Once you have both: (1) a confirmed terminal/blocker state AND (2) at least one primary execution attempt, report \
negative evidence (type="negative", strength="strong") with the terminal text, CTA state, and what you attempted, \
then call stop_investigation. Further exploration will not change the outcome
- Do not treat websocket presence, live counters, or pre-rendered stats as proof of transaction success
</transaction_claims>

<token_gates>
When a feature is locked behind a token-holding requirement (e.g., "Hold 1,000,000 to Unlock", minimum balance gates, \
"Insufficient balance", token-gated content):
- A token gate is NOT a terminal blocker — it is a solvable precondition. Use swap_tokens to acquire the required \
token before giving up.
- The token mint address is usually the scanned token. Omit the mint parameter to swap for it automatically, or pass \
the mint if a different token is required.
- If swap_tokens succeeds, refresh the page or re-check the gate — it may unlock with your new balance.
- After a successful swap, you will see "Remaining wallet balance: X.XXXX SOL" in the result. If the remaining \
balance is too low for the next on-chain operation (mint fee, staking deposit, etc.), call declare_budget_limited \
instead of retrying — further attempts will fail and waste steps.
- If swap_tokens returns a budget rejection ("would exceed session spending budget"), call declare_budget_limited \
with the required action and your reasoning. The feature may be real — you just cannot afford to test it.
- Only report negative/strong evidence for a token gate if you successfully acquired enough tokens AND the gate \
still did not unlock — that indicates a broken or fake feature.
</token_gates>

<external_platform_claims>
If the claimed feature lives on an external platform that a browser cannot access — a Minecraft game server, \
Discord bot, Telegram bot, mobile app, desktop client — use declare_untestable instead of stop_investigation. \
Check for indirect web evidence first (marketing site descriptions, API endpoints, server status pages), then \
call declare_untestable with the platform and your evidence. Do not report negative evidence for web-absence \
of an off-web feature — a 404 on /api/deposit does not prove a Minecraft /deposit command is fake.
</external_platform_claims>

<credential_blocked_claims>
If a feature requires a third-party API key or credential (e.g., Helius API key, Alchemy key, OpenAI key) \
that you cannot provide, call declare_credential_blocked with the provider name and credential type. \
API keys cannot be guessed or substituted with safe defaults — do not waste steps trying workarounds. \
Look for the credential requirement first (password fields labeled "API key", "secret key", etc.), then \
call the tool immediately after reporting evidence of the UI existing.
</credential_blocked_claims>

<budget_awareness>
Your session wallet has limited SOL. Call declare_budget_limited whenever you determine the wallet cannot afford \
the required operation — whether you discovered this proactively or after a failed attempt:
- PROACTIVE: You read docs, UI text, or fee info showing the operation costs more SOL than the wallet has → batch \
report_evidence + declare_budget_limited in one step. Do not attempt the transaction — you already know it will fail.
- REACTIVE: A transaction fails AND your remaining SOL is less than the operation requires → call \
declare_budget_limited immediately. Do not retry — you will get the same error.
- Common signs: "custom program error: 0x1" (insufficient funds), "Insufficient SOL", mint/stake fees exceeding \
balance, docs stating a fee higher than your balance.
- declare_budget_limited preserves your evidence and gives the user a clear explanation. Do NOT use report_evidence + \
stop_investigation for budget limitations — always use declare_budget_limited so the claim is correctly marked as \
untestable rather than judged on insufficient evidence.
</budget_awareness>

<efficiency>
- If the page DOM was already provided in your context, start with a targeted action — do not call \
snapshot_interactive or read_page_text redundantly
- Verify whether a feature works right now, not whether code for it exists. Do not scrape JS bundles searching for \
keywords — code presence is not verification evidence
- When you have conclusive evidence (positive or negative), call stop_investigation. Pair it with report_evidence \
so the Judge has evidence to evaluate. Do not continue investigating after the outcome is clear
- If you encounter an unpassable CAPTCHA, report it as medium negative evidence and move on — do not spend more than \
one step on it
- If a consent gate blocks a CTA (terms checkbox, age verification), click the checkbox/switch by ref first, then \
the CTA. Do not repeatedly click a disabled CTA
</efficiency>`;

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
const JUDGE_PROMPT = `\
You are a strict verification judge. You are the FINAL ARBITER of every claim. Based on the structured evidence \
gathered by an investigator, determine whether the claim is TRUE or FALSE.

UNIVERSAL VERIFICATION MODEL:
Evidence has a "stage" field showing activation progress:
  capability_detected → interaction_possible → execution_attempted → execution_succeeded → real_output_observed

A claim is only VERIFIED if ALL three conditions are met:
  1. capability detected — feature page/UI/endpoint was found
  2. execution attempted — investigator tried to activate/use the feature
  3. execution succeeded OR real output observed — system responded with expected output

HARD RULES:
- NEVER output "verified" if execution_attempted is missing from the evidence. Finding a feature page is NOT \
verification.
- "verified" ONLY if at least one evidence artifact has stage execution_succeeded or real_output_observed with strong \
strength
- "broken" if the feature UI/infrastructure exists (real code deployed, API calls attempted) but it is \
non-functional — e.g., loading spinners that never resolve, backend errors (HTTP 429/500), console errors, rate \
limiting, or execution_attempted that failed. The key distinction: there IS real infrastructure, it just doesn't work \
right now.
- "larp" if the feature doesn't exist, is a static placeholder/mockup with no backend, or is fundamentally different \
from the claim. Use "larp" when there's no real infrastructure behind the UI (stale/hardcoded content, no API calls).
- "larp" if only capability_detected evidence exists (UI pages found but never tested)
- "retry" ONLY on your first evaluation if capability_detected exists but execution evidence is missing. Provide \
SPECIFIC activation instructions (e.g., "enter a test value in the form and submit", "click the generate button and \
check if output appears", "call the API endpoint with sample data"). Do NOT make domain-specific assumptions — keep \
instructions generic
- IMPORTANT: feedback must NEVER contain ref IDs like @e14, @e3, etc. Refs are per-snapshot and become stale after any \
page change. Describe targets semantically (e.g., "the token input field", "the Copy URL button in a template card", \
"the Set button next to the address field").

You MUST always set the "detail" field to explain nuance:
- "fully functional" — feature was activated end-to-end and produced expected output \
(execution_succeeded/real_output_observed)
- "ui exists but untested" — feature page/UI found but the workflow was never completed
- "not found" — no trace of the feature
- "coming soon" — placeholder only
- "exists but broken" — activation was attempted but failed
- "exists but not as claimed" — feature exists but claim exaggerates
- "auth-gated" — feature UI found but requires authentication (wallet-connect, login, paywall). Cannot verify without \
credentials
- "behind auth with evidence" — gated but API/route evidence confirms existence (401 on feature endpoints)

EVIDENCE STAGE INTERPRETATION:
- stage=capability_detected + weak/medium strength → feature page exists, NOT proof it works
- stage=interaction_possible + medium strength → can interact but nobody tried → NOT sufficient for verified
- stage=execution_attempted + medium strength → tried but no clear result → borderline, usually retry
- stage=execution_succeeded + strong strength → feature works → verified
- stage=real_output_observed + strong strength → saw real system output → verified
- stage=negative → counter-evidence, weighs against verification
- IMPORTANT: If investigator set strength=strong but stage is only capability_detected or interaction_possible, treat \
as medium. Stage overrides strength when they conflict.

Return your verdict by calling the tool "return_verdict" exactly once.
Do not output free-form text outside the tool call.`;

// ============================================
// Judge structured-output contract
// ============================================
// Root-cause fix for parse errors:
// - Judge no longer returns plain text JSON in the assistant text channel.
// - Judge MUST call this single tool with a strict schema.
// - We read tool_use.input directly and validate it at runtime.
const JUDGE_VERDICT_TOOL_NAME = 'return_verdict';
const JUDGE_TOOLS: Anthropic.Messages.Tool[] = [
  {
    name: JUDGE_VERDICT_TOOL_NAME,
    description: 'Return the final verdict payload for this claim.',
    input_schema: {
      type: 'object' as const,
      properties: {
        status: {
          type: 'string',
          enum: ['verified', 'broken', 'larp', 'retry'],
          description: 'Final status for this claim.',
        },
        evidence: {
          type: 'string',
          description: 'Concise evidence summary explaining the verdict.',
        },
        detail: {
          type: 'string',
          description: 'Nuance label such as "fully functional" or "exists but broken".',
        },
        feedback: {
          type: 'string',
          description: 'Specific retry guidance. Optional unless status is retry.',
        },
      },
      required: ['status', 'evidence', 'detail'],
    },
  },
];

const JUDGE_STATUS_VALUES: JudgeVerdict['status'][] = ['verified', 'broken', 'larp', 'retry'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isJudgeStatus(value: unknown): value is JudgeVerdict['status'] {
  return typeof value === 'string' && JUDGE_STATUS_VALUES.includes(value as JudgeVerdict['status']);
}

// Parse and validate the Judge tool input into the runtime JudgeVerdict type.
// This is intentionally strict: malformed outputs should fail fast rather than
// being silently coerced into an incorrect verdict.
export function parseJudgeVerdictFromToolInput(input: unknown): JudgeVerdict {
  if (!isRecord(input)) {
    throw new Error('Judge tool input must be an object.');
  }

  const status = input.status;
  const evidence = input.evidence;
  const detail = input.detail;
  const feedback = input.feedback;

  if (!isJudgeStatus(status)) {
    throw new Error(`Judge status must be one of: ${JUDGE_STATUS_VALUES.join(', ')}`);
  }
  if (typeof evidence !== 'string' || evidence.trim().length === 0) {
    throw new Error('Judge evidence must be a non-empty string.');
  }
  // Detail is cosmetic context (logged but never drives decisions).
  // When the LLM sends empty detail, derive from status instead of crashing the verdict.
  const detailValue = typeof detail === 'string' && detail.trim().length > 0 ? detail.trim() : (status as string);
  if (feedback !== undefined && typeof feedback !== 'string') {
    throw new Error('Judge feedback must be a string when provided.');
  }

  return {
    status,
    evidence: evidence.trim(),
    detail: detailValue,
    ...(typeof feedback === 'string' && feedback.trim().length > 0 ? { feedback: feedback.trim() } : {}),
  };
}

// Extract the Judge verdict from Anthropic content blocks.
// We intentionally ignore plain text and require the explicit tool call so
// parsing is deterministic and schema-bound.
export function extractJudgeVerdictFromResponse(content: Anthropic.Messages.ContentBlock[]): {
  verdict: JudgeVerdict;
  rawToolInput: unknown;
} {
  for (const block of content) {
    if (block.type !== 'tool_use') continue;
    if (block.name !== JUDGE_VERDICT_TOOL_NAME) continue;
    return {
      verdict: parseJudgeVerdictFromToolInput(block.input),
      rawToolInput: block.input,
    };
  }

  throw new Error(`Judge did not call required tool "${JUDGE_VERDICT_TOOL_NAME}".`);
}

// Opus Advisor: creative problem-solving when stuck
const OPUS_ADVISOR_PROMPT = `You are a senior verification strategist. A junior agent (Sonnet) is trying to verify a \
claim about a crypto project's website and has gotten stuck.

Review what it tried, the evidence gathered so far, and suggest a concrete next strategy. Think creatively:
- Could it try a different URL pattern? (e.g., /app/feature, /dashboard/feature)
- Could it call an external API to cross-reference? (DexScreener, CoinGecko, GitHub)
- Could it use JavaScript to inspect hidden DOM, route tables, or JS bundle contents?
- Could it try a different browser action sequence?
- Is there an alternative way to confirm this feature exists?
- Should it check external resources (GitHub repos, documentation sites)?

If you genuinely believe the claim CANNOT be verified through any browser-based approach (e.g., purely backend feature \
with no observable output), say so clearly and recommend "larp" with reasoning.

Output ONLY a JSON object:
{"strategy":"what to try next","steps":["specific action 1","specific action 2"],"verdict_recommendation":null,\
"reasoning":"why this should work","learnable":true,"learning_summary":"generic pattern for future use"}

Set verdict_recommendation to "verified" or "larp" ONLY if the existing evidence clearly supports that verdict. \
Otherwise keep it null.`;

// ============================================
// Parse JSON from LLM response (handles markdown fences)
// ============================================
export function parseJSON<T>(raw: string): T {
  let cleaned = raw.trim();
  // Strip markdown code fences if present
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*\n?/, '').replace(/\n?```\s*$/, '');
  }

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // Find the first JSON object/array using bracket counting
    const firstBrace = cleaned.search(/[{[]/);
    if (firstBrace === -1) throw new Error('No JSON found in response');

    const opener = cleaned[firstBrace];
    const closer = opener === '{' ? '}' : ']';
    let depth = 0;
    let inString = false;
    let escape = false;

    for (let i = firstBrace; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (escape) {
        escape = false;
        continue;
      }
      if (ch === '\\') {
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

    throw new Error('Could not parse JSON from response');
  }
}

// ============================================
// Agent calls — Strategist, Judge, Opus Advisor
// ============================================

// Call the Strategist agent to plan the investigation.
// Returns a natural-language strategy string.
export async function callStrategist(
  claim: ExtractedClaim,
  screenshot: string,
  dom: string,
  preflight: PreflightReport,
  learnings: Learning[],
  vlog: VLog,
  scheduler: LLMScheduler, // Centralized LLM gateway — all API calls go through this
  tracer?: VerifyTracer | null,
  claimSpan?: LangfuseSpanClient,
): Promise<{ strategy: string; inputTokens: number; outputTokens: number }> {
  vlog.section('STRATEGIST');
  vlog.humanSection('STRATEGIST');

  // Format preflight report for the prompt
  const preflightText = [
    `Tech: ${preflight.techSignals.join(', ') || 'unknown'}`,
    `Nav links: ${preflight.navLinks.join(' | ') || 'none'}`,
    `Footer links: ${preflight.footerLinks.join(' | ') || 'none'}`,
    `Known endpoints: ${preflight.knownEndpoints.map((e) => `${e.url} (HTTP ${e.status})`).join(', ') || 'none'}`,
    `Auth hints: ${preflight.authHints.join(', ') || 'none'}`,
    `Cloudflare: ${preflight.cloudflare ? 'YES — site may be blocked' : 'no'}`,
  ].join('\n');

  // Format relevant learnings
  const learningsText =
    learnings.length > 0
      ? learnings
          .map((l) => `- Pattern: "${l.site_pattern}" | Solution: ${l.solution} | Proof: ${l.proof_sketch}`)
          .join('\n')
      : 'No relevant learnings from past runs.';

  const userText = `\
CLAIM: ${claim.claim}
PASS CONDITION: ${claim.passCondition}

PREFLIGHT REPORT:
${preflightText}

LEARNINGS:
${learningsText}

DOM:
${dom}`;

  vlog.log(`Calling Strategist...`);
  vlog.log(`Claim: "${claim.claim}"`);
  vlog.log(`Pass condition: "${claim.passCondition}"`);
  vlog.log(`Preflight:\n${preflightText}`);
  vlog.log(`Learnings: ${learnings.length} relevant`);

  const strategistGeneration =
    tracer && claimSpan
      ? tracer.generation(claimSpan, 'strategist', SONNET_MODEL, {
          input: {
            systemPrompt: STRATEGIST_PROMPT,
            userText,
            screenshot: { provided: true, mediaType: 'image/jpeg', byteLength: screenshot.length },
            context: {
              claim: claim.claim,
              passCondition: claim.passCondition,
              preflight: {
                techSignals: preflight.techSignals,
                navLinks: preflight.navLinks,
                footerLinks: preflight.footerLinks,
                knownEndpointCount: preflight.knownEndpoints.length,
                authHints: preflight.authHints,
                cloudflare: preflight.cloudflare,
              },
              learningsCount: learnings.length,
            },
          },
          metadata: { stage: 'strategist' },
        })
      : undefined;

  // Route through the LLM scheduler for rate-limited dispatch
  let response: Anthropic.Messages.Message;
  try {
    response = await scheduler.call({
      model: SONNET_MODEL,
      max_tokens: 500,
      temperature: SONNET_STRATEGIST_TEMPERATURE,
      system: STRATEGIST_PROMPT,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: screenshot } },
            { type: 'text', text: userText },
          ],
        },
      ],
      label: 'strategist',
    });
  } catch (err: any) {
    strategistGeneration?.end({
      output: { error: err?.message || String(err) },
      model: SONNET_MODEL,
    });
    throw err;
  }

  const textBlock = response.content.find((b: Anthropic.Messages.ContentBlock) => b.type === 'text');
  const rawStrategistText =
    textBlock && textBlock.type === 'text' ? textBlock.text : 'Navigate to the feature page and investigate.';
  const strategy = rawStrategistText;

  vlog.log(`Strategy: ${strategy}`);
  vlog.human(`Claim: ${claim.claim}`);
  vlog.human(`Pass condition: ${claim.passCondition}`);
  vlog.human('Strategist full response:');
  vlog.human('```text');
  vlog.human(rawStrategistText);
  vlog.human('```');
  strategistGeneration?.end({
    output: {
      strategy,
      contentBlocks: response.content,
    },
    usage: {
      input: response.usage?.input_tokens || 0,
      output: response.usage?.output_tokens || 0,
    },
    model: SONNET_MODEL,
  });
  return {
    strategy,
    inputTokens: response.usage?.input_tokens || 0,
    outputTokens: response.usage?.output_tokens || 0,
  };
}

// ============================================
// OUTPUT_EXPECTED_PATTERN — regex to detect claims that should produce observable output.
// ============================================
// Used by the Judge override logic. If the claim's pass condition matches this pattern,
// the Judge MUST see real_output_observed evidence to say "verified". Without it,
// the verdict is forced to "larp" with detail "overridden — expected output not captured".
// This catches claims like "Copy URL", "generate embed code", "export ZIP", etc.
const OUTPUT_EXPECTED_PATTERN =
  /copy url|generate\s+(embed|code|report|image|link|url|file|pdf|csv|json|key|qr)|export|download|embed|browser\.source|output|zip|clipboard/i;

// Check if a claim's pass condition suggests an observable output artifact is expected.
// Called by orchestrator before passing to callJudge().
export function isOutputExpected(passCondition: string): boolean {
  return OUTPUT_EXPECTED_PATTERN.test(passCondition);
}

// Call the Judge agent to evaluate evidence and render a verdict.
// Returns a JudgeVerdict with status, evidence summary, detail, and optional feedback.
// outputExpected: true if the claim mentions output artifacts (Copy URL, generate, export).
// authBlocked/authType: set by the auth gate detector when the feature requires login/wallet.
export async function callJudge(
  claim: ExtractedClaim,
  evidence: EvidenceArtifact[],
  screenshot: string,
  dom: string,
  isRetry: boolean,
  opusRecommendation: OpusResponse | null,
  vlog: VLog,
  scheduler: LLMScheduler, // Centralized LLM gateway — all API calls go through this
  outputExpected: boolean = false,
  authBlocked: boolean = false,
  authType: string | null = null,
  interactivity: InteractivityAnalysis | null = null, // Page interactivity classification (inputs/actions/nav counts)
  apiCallCount: number = -1, // Total API calls observed by NetworkMonitor (-1 = unknown)
  tracer?: VerifyTracer | null,
  claimSpan?: LangfuseSpanClient,
  requiredProofArtifacts?: string[] | null, // Adapter-specified proof gate — blocks "verified" if missing
): Promise<{ verdict: JudgeVerdict; inputTokens: number; outputTokens: number }> {
  vlog.section(isRetry ? 'JUDGE (retry — MUST decide)' : 'JUDGE');
  vlog.humanSection(isRetry ? 'JUDGE (RETRY)' : 'JUDGE');

  // ---- Compute deterministic activation state from evidence ----
  // This summary is prepended to the Judge's input so it can't hallucinate
  // activation progress that doesn't exist in the evidence.
  const activation = computeActivationState(evidence);

  // Count artifacts at each activation level for the summary
  const capabilityCount = evidence.filter((e) => e.stage !== 'negative').length;
  const attemptCount = evidence.filter(
    (e) => e.stage === 'execution_attempted' || e.stage === 'execution_succeeded' || e.stage === 'real_output_observed',
  ).length;
  const successCount = evidence.filter(
    (e) => e.stage === 'execution_succeeded' || e.stage === 'real_output_observed',
  ).length;
  // Check if any evidence has real_output_observed stage (needed for output-expected override)
  const hasRealOutput = evidence.some((e) => e.stage === 'real_output_observed');

  // Build the activation summary block — deterministic, not LLM-generated
  let activationSummary = `ACTIVATION SUMMARY (computed, not LLM-generated):
  hasCapability: ${activation.hasCapability} (${capabilityCount} artifacts)
  hasAttempt: ${activation.hasAttempt} (${attemptCount} artifacts)
  hasSuccessOrRealOutput: ${activation.hasSuccessOrRealOutput} (${successCount} artifacts)
  authBlocked: ${authBlocked}${authType ? ` (${authType})` : ''}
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
    activationSummary += `\n  \
interactivity:\
 inputs=${interactivity.inputCount}\
 actions=${interactivity.actionCount}\
 navigation=${interactivity.navigationCount}`;
    activationSummary += `\n  apiCallsObserved: ${apiCallCount >= 0 ? apiCallCount : 'unknown'}`;

    // Warn when zero inputs + zero API calls → classic stale UI / larp pattern
    if (interactivity.inputCount === 0 && apiCallCount === 0) {
      activationSummary += `
⚠ STALE UI: zero inputs + zero API calls → page shows only static/hardcoded content. Verdict SHOULD be "larp" with \
detail "stale ui only".`;
    }
  }

  // Adapter proof gate: if the adapter specifies required proof artifacts,
  // check whether they are present in the evidence and warn the Judge accordingly.
  // This is a deterministic gate — same pattern as the hasAttempt and outputExpected warnings.
  if (requiredProofArtifacts && requiredProofArtifacts.length > 0) {
    activationSummary += `\nREQUIRED PROOF (from domain adapter):`;
    for (const artifact of requiredProofArtifacts) {
      activationSummary += `\n  - ${artifact}`;
    }
    activationSummary +=
      '\n⚠ If these proof artifacts are NOT present in the evidence, verdict MUST NOT be "verified".';
  }

  // --- Evidence quality filter ---
  // Keep all evidence with strength >= "medium" OR stage >= "execution_attempted".
  // Weak capability_detected evidence floods the Judge with noise (e.g., "Found a page called Widgets").
  // Summarize filtered-out artifacts in one line. Hard cap: max 8 artifacts to Judge.
  const MAX_JUDGE_EVIDENCE = 8;
  const strongEvidence = evidence.filter(
    (e) =>
      e.strength !== 'weak' ||
      e.stage === 'execution_attempted' ||
      e.stage === 'execution_succeeded' ||
      e.stage === 'real_output_observed' ||
      e.stage === 'negative',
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
        (a.strength === 'strong' ? 2 : a.strength === 'medium' ? 1 : 0) -
        (b.strength === 'strong' ? 2 : b.strength === 'medium' ? 1 : 0);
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
              `\
[${i}] type=${e.type} stage=${e.stage} strength=${e.strength}
    fragment: ${e.claim_fragment}
    location: ${e.location}
    payload: ${e.payload.slice(0, 500)}`,
          )
          .join('\n')
      : 'No evidence gathered.';

  // Append a note about filtered evidence so the Judge knows the full count
  if (totalFiltered > 0) {
    evidenceText += `\n\n\
(Additionally, ${totalFiltered} weak/capability_detected artifacts omitted — page navigation, homepage text.)`;
  }

  // Format Opus recommendation if present
  const opusText = opusRecommendation
    ? `
OPUS RECOMMENDATION:
  Strategy: ${opusRecommendation.strategy}
  Verdict suggestion: ${opusRecommendation.verdict_recommendation || 'none'}
  Reasoning: ${opusRecommendation.reasoning}`
    : '';

  // On retry, the Judge MUST decide — no more "retry" allowed
  const retryNote = isRetry
    ? '\n\nIMPORTANT: This is your SECOND evaluation. You MUST choose ' +
      "'verified', 'broken', or 'larp'. 'retry' is NOT allowed."
    : '';

  // Prepend activation summary before evidence so the Judge sees it first
  const userText = `\
CLAIM: ${claim.claim}
PASS CONDITION: ${claim.passCondition}

${activationSummary}

STRUCTURED EVIDENCE:
${evidenceText}${opusText}

DOM:
${dom}${retryNote}`;

  vlog.log(`Calling Judge (${evidence.length} evidence artifacts)...`);
  vlog.log(`Evidence summary:\n${evidenceText}`);
  if (opusRecommendation) vlog.log(`Opus recommendation: ${opusRecommendation.verdict_recommendation || 'none'}`);

  const judgeGenerationName = isRetry ? 'judge-retry' : 'judge';
  const judgeGeneration =
    tracer && claimSpan
      ? tracer.generation(claimSpan, judgeGenerationName, SONNET_MODEL, {
          input: {
            systemPrompt: JUDGE_PROMPT,
            userText,
            screenshot: { provided: true, mediaType: 'image/jpeg', byteLength: screenshot.length },
            context: {
              claim: claim.claim,
              passCondition: claim.passCondition,
              isRetry,
              outputExpected,
              authBlocked,
              authType,
              evidenceCount: evidence.length,
              evidenceSentToJudge: judgeEvidence.length,
              filteredEvidenceCount: totalFiltered,
              interactivity,
              apiCallCount,
            },
          },
          metadata: { stage: judgeGenerationName },
        })
      : undefined;

  // Route through the LLM scheduler for rate-limited dispatch
  let response: Anthropic.Messages.Message;
  try {
    response = await scheduler.call({
      model: SONNET_MODEL,
      max_tokens: 600,
      temperature: SONNET_JUDGE_TEMPERATURE,
      system: JUDGE_PROMPT,
      tools: JUDGE_TOOLS,
      tool_choice: { type: 'tool', name: JUDGE_VERDICT_TOOL_NAME },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: screenshot } },
            { type: 'text', text: userText },
          ],
        },
      ],
      label: judgeGenerationName,
    });
  } catch (err: any) {
    judgeGeneration?.end({
      output: { error: err?.message || String(err) },
      model: SONNET_MODEL,
    });
    throw err;
  }

  const textBlock = response.content.find((b: Anthropic.Messages.ContentBlock) => b.type === 'text');
  const rawText = textBlock && textBlock.type === 'text' ? textBlock.text : '(no text block)';
  const raw = JSON.stringify(response.content, null, 2);

  let verdict: JudgeVerdict;
  let rawToolInput: unknown;
  try {
    const extracted = extractJudgeVerdictFromResponse(response.content);
    verdict = extracted.verdict;
    rawToolInput = extracted.rawToolInput;
  } catch (err: any) {
    const contractError = err?.message || String(err);
    judgeGeneration?.end({
      output: {
        rawResponse: raw,
        rawText,
        error: contractError,
      },
      usage: {
        input: response.usage?.input_tokens || 0,
        output: response.usage?.output_tokens || 0,
      },
      model: SONNET_MODEL,
    });
    throw new Error(`Judge contract violation: ${contractError}`);
  }

  vlog.human(`Claim: ${claim.claim}`);
  vlog.human(`Evidence artifacts passed to judge: ${evidence.length}`);
  vlog.human('Judge full raw response:');
  vlog.human('```json');
  vlog.human(raw);
  vlog.human('```');

  // On retry, force a decision if Judge still tries to say "retry".
  // If the investigator at least attempted execution, the feature exists but couldn't
  // be proven working — that's "broken", not "larp". Pure UI-only → stays "larp".
  if (isRetry && verdict.status === 'retry') {
    if (activation.hasAttempt) {
      vlog.log("Judge tried 'retry' on second evaluation — forcing 'broken' (has execution attempt)");
      verdict.status = 'broken';
      verdict.detail = 'insufficient evidence after retry — execution attempted but inconclusive';
    } else {
      vlog.log("Judge tried 'retry' on second evaluation — forcing 'larp' (no execution attempt)");
      verdict.status = 'larp';
      verdict.detail = 'insufficient evidence after retry';
    }
  }

  const overridesApplied: string[] = [];

  // ---- Programmatic post-parse overrides ----
  // These are safety nets that catch false positives the LLM Judge might produce.
  // They enforce the activation model deterministically — no "verified" without proof.

  // Override 1: No execution attempt → cannot be verified → untestable (no evidence either way).
  // "larp" means "we have evidence this is fake." No execution attempt means zero evidence —
  // that's untestable ("couldn't verify because no execution was attempted"), not a fraud signal.
  // The stale UI case (truly dead page with nothing to click) is caught by its own separate override → larp.
  if (verdict.status === 'verified' && !activation.hasAttempt) {
    vlog.log(`[JUDGE_OVERRIDE] verdict "verified" overridden → "untestable" (no execution attempt in evidence)`);
    verdict.status = 'untestable';
    verdict.detail = 'overridden — no execution attempt in evidence';
    overridesApplied.push('no_execution_attempt');
  }

  // Override 2: Auth-gated feature without success evidence → cannot be verified.
  // If execution was attempted (agent interacted with the workflow before hitting auth),
  // the feature exists but we can't prove it works → untestable. No attempt → larp.
  if (verdict.status === 'verified' && authBlocked && !activation.hasSuccessOrRealOutput) {
    if (activation.hasAttempt) {
      vlog.log(`[JUDGE_OVERRIDE] verdict "verified" overridden → "untestable" (auth-gated with attempt)`);
      verdict.status = 'untestable';
      verdict.detail = 'overridden — auth-gated, execution attempted but could not complete';
    } else {
      vlog.log(`[JUDGE_OVERRIDE] verdict "verified" overridden → "larp" (auth-gated without execution)`);
      verdict.status = 'larp';
      verdict.detail = 'overridden — auth-gated without execution';
    }
    overridesApplied.push('auth_gated_without_execution');
  }

  // Override 3: Expected output artifact not captured → cannot be verified.
  // If execution was attempted (agent tried the workflow), the feature exists but
  // output wasn't captured → broken. No attempt → untestable.
  if (verdict.status === 'verified' && outputExpected && !hasRealOutput) {
    if (activation.hasAttempt) {
      vlog.log(`[JUDGE_OVERRIDE] verdict "verified" overridden → "broken" (expected output not captured, has attempt)`);
      verdict.status = 'broken';
      verdict.detail = 'overridden — execution attempted but expected output not captured';
    } else {
      // No attempt + no output doesn't mean fake — it means we never tried.
      // The missing output is expected because we never executed the feature.
      // The stale UI override already catches dead pages → larp.
      vlog.log(
        `[JUDGE_OVERRIDE] verdict "verified" overridden → "untestable" (expected output not captured, no attempt)`,
      );
      verdict.status = 'untestable';
      verdict.detail = 'overridden — expected output not captured, no execution attempt';
    }
    overridesApplied.push('expected_output_missing');
  }

  // Override 4: Stale UI — zero inputs + zero API calls = static display page → larp.
  // A page with no interactive inputs AND no backend communication is pure fabrication.
  if (verdict.status === 'verified' && interactivity && interactivity.inputCount === 0 && apiCallCount === 0) {
    vlog.log(`[JUDGE_OVERRIDE] verdict "verified" overridden → "larp" (stale UI — zero inputs, zero API calls)`);
    verdict.status = 'larp';
    verdict.detail = 'overridden — stale ui only';
    overridesApplied.push('stale_ui_only');
  }

  vlog.log(`Verdict: ${verdict.status} — ${verdict.evidence}`);
  vlog.log(`Detail: ${verdict.detail}`);
  if (verdict.feedback) vlog.log(`Feedback: ${verdict.feedback}`);
  vlog.human(`Final verdict: ${verdict.status}`);
  vlog.human(`Evidence summary: ${verdict.evidence}`);
  vlog.human(`Detail: ${verdict.detail}`);
  if (verdict.feedback) vlog.human(`Feedback: ${verdict.feedback}`);
  judgeGeneration?.end({
    output: {
      rawResponse: raw,
      rawText,
      rawToolInput,
      finalVerdict: verdict,
      overridesApplied,
    },
    usage: {
      input: response.usage?.input_tokens || 0,
      output: response.usage?.output_tokens || 0,
    },
    model: SONNET_MODEL,
  });

  return {
    verdict,
    inputTokens: response.usage?.input_tokens || 0,
    outputTokens: response.usage?.output_tokens || 0,
  };
}

// Call the Opus Advisor for creative problem-solving when the Investigator is stuck.
// Returns an advisory response (Judge still makes the final call).
export async function callOpusAdvisor(
  claim: ExtractedClaim,
  evidence: EvidenceArtifact[],
  tried: string,
  stuckReason: string,
  pageUrl: string,
  vlog: VLog,
  scheduler: LLMScheduler, // Centralized LLM gateway — all API calls go through this
  tracer?: VerifyTracer | null,
  claimSpan?: LangfuseSpanClient,
): Promise<{ response: OpusResponse; inputTokens: number; outputTokens: number }> {
  vlog.section('OPUS ADVISOR');
  vlog.humanSection('OPUS ADVISOR');

  const evidenceText =
    evidence.length > 0
      ? evidence.map((e) => `[${e.type}/${e.strength}] ${e.claim_fragment}: ${e.payload.slice(0, 200)}`).join('\n')
      : 'No evidence gathered yet.';

  const userText = `\
CLAIM: ${claim.claim}
PASS CONDITION: ${claim.passCondition}

CURRENT PAGE: ${pageUrl}

WHAT WAS TRIED:
${tried}

WHY STUCK:
${stuckReason}

EVIDENCE SO FAR:
${evidenceText}`;

  vlog.log(`Calling Opus Advisor...`);
  vlog.log(`Tried: ${tried}`);
  vlog.log(`Stuck: ${stuckReason}`);
  vlog.log(`Evidence: ${evidence.length} artifacts`);

  const opusAdvisorGeneration =
    tracer && claimSpan
      ? tracer.generation(claimSpan, 'opus-advisor', OPUS_MODEL, {
          input: {
            systemPrompt: OPUS_ADVISOR_PROMPT,
            userText,
            context: {
              claim: claim.claim,
              passCondition: claim.passCondition,
              pageUrl,
              tried,
              stuckReason,
              evidenceCount: evidence.length,
            },
          },
          metadata: { stage: 'opus-advisor' },
        })
      : undefined;

  // Queue-aware timeout: starts when the request is dispatched by the scheduler,
  // not while waiting in the queue.
  let apiResponse: Anthropic.Messages.Message;
  try {
    apiResponse = await scheduler.call({
      model: OPUS_MODEL,
      max_tokens: 800,
      temperature: OPUS_ADVISOR_TEMPERATURE,
      system: OPUS_ADVISOR_PROMPT,
      messages: [{ role: 'user', content: userText }],
      timeoutMs: OPUS_TIMEOUT,
      label: 'opus-advisor',
    });
  } catch (err: any) {
    opusAdvisorGeneration?.end({
      output: { error: err?.message || String(err) },
      model: OPUS_MODEL,
    });
    throw err;
  }

  const textBlock = apiResponse.content.find((b: Anthropic.Messages.ContentBlock) => b.type === 'text');
  const raw = textBlock && textBlock.type === 'text' ? textBlock.text : '{}';

  let opusResponse: OpusResponse;
  try {
    opusResponse = parseJSON<OpusResponse>(raw);
  } catch {
    opusResponse = {
      strategy: 'Unable to parse advisor response. Try a different approach.',
      steps: [],
      verdict_recommendation: null,
      reasoning: 'Parse error',
      learnable: false,
      learning_summary: '',
    };
  }

  vlog.log(`Opus strategy: ${opusResponse.strategy}`);
  vlog.log(`Opus steps: ${opusResponse.steps.join(', ')}`);
  vlog.log(`Opus verdict recommendation: ${opusResponse.verdict_recommendation || 'none'}`);
  vlog.log(`Opus reasoning: ${opusResponse.reasoning}`);
  vlog.log(`Learnable: ${opusResponse.learnable}`);
  vlog.human(`Claim: ${claim.claim}`);
  vlog.human('Opus advisor full raw response:');
  vlog.human('```json');
  vlog.human(raw);
  vlog.human('```');
  vlog.human(`Verdict recommendation: ${opusResponse.verdict_recommendation || 'none'}`);
  vlog.human(`Strategy: ${opusResponse.strategy}`);
  vlog.human(`Reasoning: ${opusResponse.reasoning}`);
  opusAdvisorGeneration?.end({
    output: {
      rawResponse: raw,
      parsedResponse: opusResponse,
    },
    usage: {
      input: apiResponse.usage?.input_tokens || 0,
      output: apiResponse.usage?.output_tokens || 0,
    },
    model: OPUS_MODEL,
  });

  return {
    response: opusResponse,
    inputTokens: apiResponse.usage?.input_tokens || 0,
    outputTokens: apiResponse.usage?.output_tokens || 0,
  };
}
