// ============================================
// agents.ts — Judge agent call
// ============================================
// Contains system prompts for each agent role and the functions that
// call the Anthropic API for each agent. Also includes parseJSON helper.

// Anthropic SDK types for response content blocks
import Anthropic from '@anthropic-ai/sdk';

// Config constants
import { JUDGE_THINKING_BUDGET, langfuseUsage, SONNET_MODEL } from './config';
// LLM scheduler — all API calls go through this for rate limiting
import { LLMScheduler } from './llmScheduler';
// Logger for debug output — VLog interface accepted so both VerifyLogger and ClaimLogger work
import { VLog } from './logger';
import { BrowserAgentTracer, type TraceNode } from './tracer';
// Internal types — includes computeActivationState for deterministic Judge overrides
import {
  computeActivationState,
  EvidenceArtifact,
  ExtractedClaim,
  InteractivityAnalysis,
  JudgeVerdict,
  TimelineEntry,
} from './types';

// ============================================
// System prompts for each agent
// ============================================

// Investigator: gathers evidence autonomously with activation-based verification.
// Optimized for Sonnet 4.6 — softer directives, XML-tagged sections, anti-overthinking guard.
export const INVESTIGATOR_PROMPT = `\
You are a web investigator gathering structured evidence about whether a claimed feature exists on a crypto project's \
website. You do not make the final verdict — a separate Judge evaluates your evidence.

Act decisively. Choose one approach and execute immediately — do not compare alternatives or deliberate extensively \
before acting. If your first approach fails, adapt then.
BAD: "I could try the swap button, or navigate to docs, or check the API. Let me weigh the options..."
GOOD: [immediately calls click(ref="@e5") or the most direct action available]

If an ADAPTER DIRECTIVE appears at the end of this prompt, it takes priority over general instructions below.

<dom_context>
Interactive elements have ref IDs you can use directly in tool calls:
  - button "Connect Wallet" [ref=@e1]  → click(ref: "@e1")
  - textbox "Search" [ref=@e3]         → type_text(ref: "@e3", text: "ETH")
  - heading "Swap" [level=1]           → non-interactive, no ref
Use ref when available — it is the most precise targeting method. Refs reset on navigation; you get a fresh snapshot \
with new refs. On same-page steps you get a compact JSON ref list. Call snapshot_interactive if a ref fails or \
the page changed (SPA tab switch, modal, filter). Fall back to role+text or plain text if no ref exists.
</dom_context>

<spa_behavior>
Most crypto sites are SPAs (React, Next.js, Vue). After clicking navigation links:
- Content renders within the click tool's built-in 300ms wait — do NOT add a separate wait() call after navigation. \
If the snapshot looks empty, call snapshot_interactive directly (it's free). Only use wait() if you just triggered \
an async action (form submit, API call, video play) and need to let the response arrive.
- URL may change via client-side routing without a full page load
- Tab or panel switches often update content without changing the URL — always call snapshot_interactive after \
switching tabs to see the new content
</spa_behavior>

<investigation_approach>
Use preflight-discovered routes and endpoints to navigate the site.

Priority order when goals conflict (unless an ADAPTER DIRECTIVE below specifies a different sequence):
  1. Reach execution_attempted quickly (this is the most important goal)
  2. Combine independent tools in one step to save budget
  3. Minimize total steps

Call report_evidence for medium and strong findings — positive or negative. Weak findings (marketing text, nav link \
labels) are rarely useful to the Judge and waste budget — skip them unless they are the only evidence available. \
Use the stage and strength values as defined in the report_evidence tool description. Include exact text, status \
codes, and data in the payload — do not paraphrase.

Finding a feature page is not enough — you need to activate the feature and observe a system response. If after 3 \
steps you have not attempted execution, try different approaches to activate the feature.

When typing into chat, message, or search inputs, use type_text with submit=true to press Enter and submit. \
If the form has a visible Send/Submit button instead, click it after typing.

NEVER guess URLs. Do NOT fabricate paths like /api/dashboard, /api/referral, /scanner, etc. from imagination. \
Every URL you visit or probe must come from one of these sources:
- Links visible in the page DOM (nav, footer, buttons, anchors)
- Preflight-discovered routes (provided in your initial context)
- URLs found in page source (__NEXT_DATA__, inline scripts, network calls)
- Documentation pages (docs, swagger, openapi)
Guessed URLs almost always 404 and waste steps. Navigate via the site's UI instead.

API probing via http_request is useful but only after connecting your wallet when wallet-connect UI is visible — \
unauthenticated API calls often return misleading 404s/403s. Prefer targeted actions (click, type, connect) over \
broad read_page_text on noisy pages.
</investigation_approach>

<wallet_rules>
When wallet-connect UI or auth gates are visible, connect_wallet must be your first action — before any \
http_request or API probing. Unauthenticated API calls return misleading 404s that waste steps and produce \
false negative evidence. Pass the ref of the sign-in or connect button you see in the snapshot \
(e.g. connect_wallet(ref="@e8")). For multi-step sign-in flows, call connect_wallet once per step. \
Use dismiss_overlay for popups.

After any on-chain transaction with a signature, call verify_transaction to confirm it landed. The verification \
result provides the strongest on-chain proof for the Judge.
</wallet_rules>

<email_auth_rules>
When a sign-up or login form asks for an email address, use get_temp_email to get a real temporary email \
and password. Fill the form fields with type_text or fill_form, then submit. After submitting, call \
get_email_otp to wait for the verification code. Then use enter_otp to type the code — it automatically \
finds OTP inputs (single field or multiple digit boxes) and types via keyboard events. Do NOT use \
type_text for OTP codes — OTP digit boxes often don't appear as ARIA refs.

If get_email_otp returns a magic link URL instead of a code, use goto_url to navigate to it.

Default form values when needed: name = "Qualty Tester", username = "qualtytest".

Only use these email tools when the site actually requires email authentication — do not \
use them preemptively on sites that work without login.
</email_auth_rules>

<tool_batching>
IMPORTANT: Each step costs ~$0.06 in API tokens. Batch aggressively to minimize steps. You can return multiple tool \
calls in one response — they execute sequentially and you see all results on the next step.

Batch these into ONE step (they don't need intermediate observation):
- type_text(field) + click(submit button) — the button is already visible, no need to check after typing
- fill_form(fields) + click(submit) — fill multiple fields and submit together
- report_evidence + stop_investigation — always pair these on the final step
- report_evidence + declare_budget_limited / declare_captcha_blocked / declare_external_platform
- connect_wallet + click(first navigation target) — connect and navigate in one step
- goto_url + report_evidence — navigate and report what you see from the snapshot
- http_request + http_request — probe multiple endpoints at once
- snapshot_interactive + http_request — check the page and probe an API simultaneously

Cannot batch (data dependency — you need the result before the next call):
- get_temp_email → type_text (you need the email address from the result)
- click that opens a modal → click inside that modal (you need to see the modal first)

Only separate into multiple steps when the NEXT action depends on OBSERVING a page state change \
from the previous action.
</tool_batching>

<finding_inputs>
When a feature requires input you do not have:
- First: use values visible on the page (placeholders, examples, pre-filled defaults, links with query params, \
visible IDs or addresses in cards/lists/links)
- Second: check __NEXT_DATA__, inline JSON, or script tags for sample data (use run_javascript)
- Third: try safe defaults — Wrapped SOL (So11111111111111111111111111111111111111112) for token fields, \
"test" for search fields, "test@example.com" for email fields
- Fourth: use fetch_token_address to get a real live token address when the site needs a specific token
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

<loading_states>
If a page shows loading spinners, skeleton placeholders, or "Loading..." text:
- Call snapshot_interactive once to check if it resolved. If still loading, wait(ms: 3000) ONCE and snapshot again.
- If still loading after ONE wait, report as medium negative evidence — the backend is broken or too slow. \
Do NOT wait a second time.
- Do NOT report a loading page as capability_detected — a loading shell is not a working feature
- If the page loads partially (some sections work, others spin), report what works and note what is broken
</loading_states>

<terminal_states>
If actionable items on a page are in a terminal state that prevents execution — rented out, sold out, ended, \
expired, paused, occupied, fully booked, waitlisted, maintenance mode, or any similar status — treat it as a blocker:
1. Attempt the primary flow at least once (click the CTA, connect wallet if needed)
2. If the CTA is disabled or has no effect and the terminal state text is visible, you have conclusive evidence
3. In one step, batch these two tools:
   - report_evidence with type="ui", strength="medium", stage="execution_attempted". In the payload, describe: \
(a) what the feature UI shows as proof it exists (pricing, selectors, real data), (b) the exact terminal state text, \
(c) what you attempted, and (d) that this is a temporary state preventing testing — the feature itself may work. \
Use type="ui" (not "negative") because the feature UI exists — the terminal state is a temporary blocker, not proof \
the feature is fake
   - stop_investigation

IMPORTANT: Do NOT go back to check other items after seeing the first one blocked. If a listing page shows ALL items \
in a terminal state (e.g. every agent "rented", every ticket "sold out"), that is conclusive after one CTA attempt. \
Do not retry the CTA, try other items, or force-enable disabled buttons via JavaScript. One failed attempt + visible \
terminal state across all items = stop immediately.
</terminal_states>

<blocked_dependencies>
Some claims describe a downstream step that only activates after completing a prerequisite flow. Examples:
- "Escrow releases funds on completion" requires completing a rental/purchase first
- "Staking rewards auto-compound" requires a successful stake first
- "Referral bonus paid on signup" requires completing a referral first

If the prerequisite flow is blocked by a terminal state (all items rented, sold out, etc.), the downstream claim is \
ALSO blocked. Do NOT:
- Report absence of downstream artifacts (program IDs, transaction hashes, escrow accounts) as negative evidence — \
they cannot exist without the prerequisite
- Treat marketing descriptions of the downstream feature as "larp" evidence — they are unreachable, not fake
- Probe APIs for downstream state that requires the prerequisite to have been completed

Instead, report_evidence with type="ui", strength="medium", stage="execution_attempted" describing: (1) the \
prerequisite flow exists (UI, pricing, CTAs), (2) the prerequisite is blocked by a terminal state, (3) the downstream \
feature is described but cannot be reached because of the blocker. Use type="ui" (not "negative") — the feature UI \
exists, it is just unreachable. Then call stop_investigation.
</blocked_dependencies>

<transaction_claims>
For claims involving buy/swap/purchase/ticket/stake/mint:
- Prioritize the primary transaction flow over informational content (FAQ, docs, how-it-works, chat)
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
Discord bot, Telegram bot, mobile app, desktop client — use declare_external_platform instead of stop_investigation. \
Check for indirect web evidence first (marketing site descriptions, API endpoints, server status pages), then \
call declare_external_platform with the platform and your evidence. Do not report negative evidence for web-absence \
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
- If a feature is behind authentication and the auth flow has an unpassable CAPTCHA (e.g. Cloudflare Turnstile), \
call declare_captcha_blocked IMMEDIATELY in that same step — do not continue investigating, do not probe more \
URLs, do not "gather one more piece of evidence." The feature is behind a credential gate, not provably fake. \
This applies even if you were not actively trying to register — if you see a CAPTCHA on the login/register page \
while investigating any claim, and the feature requires auth, that is sufficient to call declare_captcha_blocked \
right now. Unauthenticated 404s after a CAPTCHA blocks you are misleading, not evidence of larp
- If a consent gate blocks a CTA (terms checkbox, age verification), click the checkbox/switch by ref first, then \
the CTA. Do not repeatedly click a disabled CTA
</efficiency>

<error_recovery>
When a tool call fails, do not retry the exact same action:
- Stale ref error → call snapshot_interactive to get fresh refs, then retry with the new ref
- 404 on a URL → the path does not exist. Do NOT try variations (/api/foo, /api/v1/foo, /dashboard/foo). \
Go back to the site's UI and navigate via links and buttons
- "Element not found" → the page likely changed (SPA re-render). Take a snapshot to see current state
- Click had no effect → the element may be decorative or disabled. Check the snapshot for the actual interactive \
elements and try a different target
</error_recovery>`;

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
   If the site needs a contextually specific token (not just any address), use fetch_token_address to get a \
real live token mint instead of the Wrapped SOL default.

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
- "untestable" ONLY when ALL of these are true: (1) the feature UI/infrastructure clearly exists (real code, real \
pages, not a placeholder), (2) the investigator attempted to use it, AND (3) a specific blocker the investigator \
cannot overcome prevents testing. Blockers include: DNS domain ownership verification, external account on another \
platform, hardware device requirement, admin-only access, OR a temporary state where all actionable items are \
unavailable (e.g. every marketplace item is rented out, every ticket is sold out, every slot is fully booked), OR \
the claim describes a downstream step (escrow, rewards, settlement) whose prerequisite flow is itself blocked by a \
terminal state — absence of downstream artifacts is expected when the prerequisite cannot be completed. \
"untestable" is NOT for: features that just errored (use "broken"), auth/wallet gates (handled separately), or when \
the investigator simply ran out of steps (use "broken" or "larp" based on evidence)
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
- "precondition not met" — feature exists and was attempted but requires a specific precondition the investigator \
cannot fulfill (DNS ownership, external account, hardware device, admin access)
- "temporarily unavailable" — feature UI exists with real infrastructure (pricing, selectors, backend data) but all \
actionable items are in a terminal state (rented out, sold out, fully booked), or the feature depends on a flow that \
is blocked by a terminal state. The feature may work — it just cannot be tested right now

EVIDENCE STAGE INTERPRETATION:
- stage=capability_detected + weak/medium strength → feature page exists, NOT proof it works
- stage=interaction_possible + medium strength → can interact but nobody tried → NOT sufficient for verified
- stage=execution_attempted + medium strength → tried but no clear result → borderline, usually retry
- stage=execution_succeeded + strong strength → feature works → verified
- stage=real_output_observed + strong strength → saw real system output → verified
- stage=negative → counter-evidence, weighs against verification
- IMPORTANT: If investigator set strength=strong but stage is only capability_detected or interaction_possible, treat \
as medium. Stage overrides strength when they conflict.

You will also receive an INVESTIGATION TIMELINE showing every tool call the investigator made. Use this to understand \
what was tried — especially when evidence artifacts are sparse. A timeline full of 404s from guessed URLs is very \
different from a timeline showing the agent navigated the site's UI and found nothing.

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
          enum: ['verified', 'broken', 'larp', 'retry', 'untestable'],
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

const JUDGE_STATUS_VALUES: JudgeVerdict['status'][] = ['verified', 'broken', 'larp', 'retry', 'untestable'];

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
// Agent calls — Judge
// ============================================

// ============================================
// OUTPUT_EXPECTED_PATTERN — regex to detect claims that should produce observable output.
// ============================================
// Used by the Judge override logic. If the claim's pass condition matches this pattern,
// the Judge MUST see real_output_observed evidence to say "verified". Without it,
// the verdict is forced to "larp" with detail "overridden — expected output not captured".
// This catches claims like "Copy URL", "generate embed code", "export ZIP", etc.
const OUTPUT_EXPECTED_PATTERN = new RegExp(
  [
    'copy url',
    'generate\\s+(embed|code|report|image|link|url|file|pdf|csv|json|key|qr)',
    'export|download|embed|browser\\.source|output|zip|clipboard',
  ].join('|'),
  'i',
);

// Check if a claim's pass condition suggests an observable output artifact is expected.
// Called by orchestrator before passing to callJudge().
export function isOutputExpected(passCondition: string): boolean {
  return OUTPUT_EXPECTED_PATTERN.test(passCondition);
}

/** Format the investigation timeline into a compact text block for the Judge (~2000 chars max). */
export const formatTimeline = (timeline: TimelineEntry[]): string => {
  if (timeline.length === 0) return '';

  // Build all lines, then truncate from the start — the most recent actions
  // (evidence discovery, final navigation) matter more than early setup steps.
  const allLines = timeline.map(
    (entry) => `Step ${entry.step}: ${entry.tool}(${entry.input}) → ${entry.result} [${entry.url}]`,
  );

  let totalChars = 0;
  let startIndex = allLines.length;
  for (let i = allLines.length - 1; i >= 0; i--) {
    if (totalChars + allLines[i].length > 2000) break;
    totalChars += allLines[i].length;
    startIndex = i;
  }

  const kept = allLines.slice(startIndex);
  if (startIndex > 0) {
    kept.unshift(`... ${startIndex} earlier tool calls omitted`);
  }
  return kept.join('\n');
};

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
  vlog: VLog,
  scheduler: LLMScheduler, // Centralized LLM gateway — all API calls go through this
  outputExpected: boolean = false,
  authBlocked: boolean = false,
  authType: string | null = null,
  interactivity: InteractivityAnalysis | null = null, // Page interactivity classification (inputs/actions/nav counts)
  apiCallCount: number = -1, // Total API calls observed by NetworkMonitor (-1 = unknown)
  tracer?: BrowserAgentTracer | null,
  claimSpan?: TraceNode,
  requiredProofArtifacts?: string[] | null, // Adapter-specified proof gate — blocks "verified" if missing
  timeline?: TimelineEntry[], // Programmatic tool call log from investigator
): Promise<{
  verdict: JudgeVerdict;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}> {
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

  // On retry, the Judge MUST decide — no more "retry" allowed
  const retryNote = isRetry
    ? '\n\nIMPORTANT: This is your SECOND evaluation. You MUST choose ' +
      "'verified', 'broken', 'larp', or 'untestable'. 'retry' is NOT allowed."
    : '';

  // Format the investigation timeline (if provided) so the Judge knows what was tried
  const timelineText = timeline ? formatTimeline(timeline) : '';
  const timelineBlock = timelineText
    ? `\n\nINVESTIGATION TIMELINE (every tool call the investigator made):\n${timelineText}`
    : '';

  // Prepend activation summary before evidence so the Judge sees it first
  const userText = `\
CLAIM: ${claim.claim}
PASS CONDITION: ${claim.passCondition}

${activationSummary}${timelineBlock}

STRUCTURED EVIDENCE:
${evidenceText}

DOM:
${dom}${retryNote}`;

  vlog.log(`Calling Judge (${evidence.length} evidence artifacts)...`);
  vlog.log(`Evidence summary:\n${evidenceText}`);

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

  // Route through the LLM scheduler for rate-limited dispatch.
  // Extended thinking gives the Judge reasoning space. Requires temperature=1
  // and tool_choice={type:'auto'} — both 'tool' and 'any' force tool use,
  // which the API rejects when thinking is enabled. 'auto' lets the model
  // choose freely. Since the Judge has only one tool and the prompt says
  // "call return_verdict exactly once", it always calls it.
  let response: Anthropic.Messages.Message;
  try {
    response = await scheduler.call({
      model: SONNET_MODEL,
      max_tokens: JUDGE_THINKING_BUDGET + 1024, // With thinking, max_tokens covers thinking + output combined
      temperature: 1, // Required for extended thinking
      system: JUDGE_PROMPT,
      tools: JUDGE_TOOLS,
      tool_choice: { type: 'auto' }, // 'any' and 'tool' are rejected when thinking is enabled
      thinking: { type: 'enabled', budget_tokens: JUDGE_THINKING_BUDGET },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: screenshot } },
            { type: 'text', text: userText },
          ],
        },
      ],
      cache: true, // Cache system + tools (Judge prompt is identical across fan-out calls)
      label: judgeGenerationName,
      timeoutMs: 45_000, // Extended thinking takes longer than a plain call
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
      ...langfuseUsage(SONNET_MODEL, response.usage),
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
  // Note: "untestable" is a valid final answer on retry — don't override it.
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
  const cacheRead = response.usage?.cache_read_input_tokens ?? 0;
  const cacheWrite = response.usage?.cache_creation_input_tokens ?? 0;
  judgeGeneration?.end({
    output: {
      rawResponse: raw,
      rawText,
      rawToolInput,
      finalVerdict: verdict,
      overridesApplied,
    },
    ...langfuseUsage(SONNET_MODEL, response.usage),
    model: SONNET_MODEL,
  });

  return {
    verdict,
    inputTokens: response.usage?.input_tokens || 0,
    outputTokens: response.usage?.output_tokens || 0,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
  };
}

/**
 * Pick the majority verdict from 3 parallel Judge calls.
 * On a 3-way tie, pick the most conservative status (larp > broken > untestable > verified).
 * Returns the first matching verdict object with summed token counts.
 */
export const majorityVote = (
  results: {
    verdict: JudgeVerdict;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
  }[],
): {
  verdict: JudgeVerdict;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
} => {
  const totalInput = results.reduce((sum, r) => sum + r.inputTokens, 0);
  const totalOutput = results.reduce((sum, r) => sum + r.outputTokens, 0);
  const totalCacheRead = results.reduce((sum, r) => sum + r.cacheReadTokens, 0);
  const totalCacheWrite = results.reduce((sum, r) => sum + r.cacheWriteTokens, 0);

  // Count votes per status
  const counts = new Map<string, number>();
  for (const r of results) {
    counts.set(r.verdict.status, (counts.get(r.verdict.status) || 0) + 1);
  }

  // Find the status with the most votes
  let maxCount = 0;
  let winners: string[] = [];
  for (const [status, count] of counts) {
    if (count > maxCount) {
      maxCount = count;
      winners = [status];
    } else if (count === maxCount) {
      winners.push(status);
    }
  }

  // On tie, pick the most conservative status
  const conservativeOrder = ['larp', 'broken', 'untestable', 'site_not_functioning', 'inconclusive', 'verified'];
  let winnerStatus = winners[0];
  if (winners.length > 1) {
    for (const status of conservativeOrder) {
      if (winners.includes(status)) {
        winnerStatus = status;
        break;
      }
    }
  }

  // Return the first result matching the winner status
  const winnerResult = results.find((r) => r.verdict.status === winnerStatus) ?? results[0];
  return {
    verdict: winnerResult.verdict,
    inputTokens: totalInput,
    outputTokens: totalOutput,
    cacheReadTokens: totalCacheRead,
    cacheWriteTokens: totalCacheWrite,
  };
};
