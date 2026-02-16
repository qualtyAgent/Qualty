// ============================================
// investigator.ts — Autonomous browser exploration loop (lean context)
// ============================================
// Runs the Sonnet-powered Investigator agent in a loop, executing tools
// and gathering structured evidence. Returns when steps are exhausted,
// guidance is requested, or the agent has gathered enough evidence.
//
// Lean context engine:
// - First visit or content change → full annotated YAML snapshot with [ref=@eN] markers
// - Same page, same content → compact JSON ref list (much smaller)
// - Evidence: delta of new items + one-line state summary (no full dump every step)
// - Old screenshots replaced with "[previous screenshot]" to keep context lean

// Anthropic SDK types
import Anthropic from '@anthropic-ai/sdk';

// Playwright types
import { Page, BrowserContext } from 'playwright';

// Config constants
import {
  anthropic,
  SONNET_MODEL,
  OPUS_MODEL,
  STEP_TIMEOUT,
  OPUS_TIMEOUT,
  CLAIM_TIMEOUT,
  NO_PROGRESS_LIMIT,
  MAX_BONUS,
  BONUS_BATCH,
  MAX_OPUS_INPUT_STEPS,
  LARGE_SNAPSHOT_THRESHOLD,
} from './config';

// Internal types — includes activation state helpers for tracking goal progress
import { EvidenceArtifact, VerifyClaim, SnapshotResult, ActivationState, computeActivationState } from './types';

// Logger
import { VerifyLogger } from './logger';

// Investigator prompt + Opus INPUT UNLOCK MODE prompt for input-gated escalation
import { INVESTIGATOR_PROMPT, INPUT_UNLOCK_PROMPT } from './agents';

// Tool registry and executor
import { TOOLS } from './tools/registry';
import { executeTool } from './tools/executeTool';

// Utils
import { takeScreenshot } from './utils/screenshot';
import { extractDOM } from './utils/domSummary';
import { NON_VISUAL_TOOLS, checkProgress, isSuccessfulToolResult } from './utils/progress';

// Input gate resolver — deterministic detection, classification, resolution, and
// verification of input-gated UI states. Handles the full pipeline without LLM calls:
// detect gate → classify input type → resolve value (on-page or safe default) →
// verify unlock succeeded. Falls back to Opus callOpusInputUnlock only when
// deterministic resolution fails.
import {
  detectInputGate,
  resolveValue,
  verifyUnlock,
  capturePreUnlockState,
  InputGateDetection,
  InputGateResolution,
} from './utils/inputGate';

// Auth gate detector — detects login/wallet/paywall walls and classifies the auth type.
// When detected, the Investigator stops wasting steps and auto-emits evidence.
import { detectAuthGate, AuthType } from './utils/authGate';

// Ambient page monitors — passive console error + network request tracking.
// Passed through to executeTool for post-action evidence emission.
import { PageMonitors } from './utils/pageMonitors';

// Auth gate config — extension point for future wallet/login automation
import { AUTH_ENABLED, AUTH_TYPES_ALLOWED } from './config';

// ============================================
// callOpusInputUnlock — Opus mini-loop for input-gated UI flows
// ============================================
// Runs Opus in INPUT UNLOCK MODE for up to MAX_OPUS_INPUT_STEPS turns with
// a hard cap of 3 tool calls total. Opus fills the best textbox ref and
// clicks the blocked CTA to unblock the UI flow.
//
// The prompt tells Opus to:
// 1. Extract a candidate value from the current page (innerText, __NEXT_DATA__, localStorage)
// 2. If none found, generate a syntactically valid value matching the format
// 3. type_text into the chosen input ref
// 4. Click the next blocked CTA
// 5. Stop immediately after CTA enables / toast / URL change / clipboard capture
async function callOpusInputUnlock(
  page: Page,
  context: BrowserContext,
  claim: VerifyClaim,
  evidence: EvidenceArtifact[],
  snapshot: SnapshotResult,
  gate: InputGateDetection,
  vlog: VerifyLogger,
  monitors?: PageMonitors, // Ambient console + network monitors — forwarded to executeTool for post-action probes
): Promise<{
  resolved: boolean; // Whether the gate was unblocked
  signal: string; // What success signal was detected
  inputTokens: number;
  outputTokens: number;
  llmCalls: number;
  updatedSnapshot: SnapshotResult; // Latest snapshot after Opus actions
}> {
  // Map from new InputGateDetection fields to what Opus needs:
  // textboxRef is the best ref (was textboxRefs[0] in old type)
  const bestRef = gate.textboxRef || gate.allTextboxRefs[0];
  const ctaLabels = gate.disabledCtaLabels.join(', ');

  vlog.log(`[ESCALATE_OPUS_INPUT] using ref=${bestRef}`);

  // Take fresh screenshot and snapshot for Opus context
  const [opusScreenshot, opusSnapshot] = await Promise.all([takeScreenshot(page), extractDOM(page)]);
  let latestSnapshot = opusSnapshot;

  // Build Opus conversation with specific instructions about the ref and CTAs.
  // Opus sees the screenshot, full DOM, and explicit instructions to fill the input.
  const opusMessages: Anthropic.Messages.MessageParam[] = [
    {
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: opusScreenshot } },
        {
          type: 'text',
          text:
            `CLAIM: ${claim.claim}\n\n` +
            `Current URL: ${page.url()}\n\n` +
            `DOM:\n${opusSnapshot.full}\n\n` +
            `INPUT GATE DETECTED:\n` +
            `- Fill: ref=${bestRef} (textbox)\n` +
            `- Blocked CTAs: ${ctaLabels}\n\n` +
            `First try run_javascript to extract a candidate value from the page ` +
            `(document.body.innerText, __NEXT_DATA__, localStorage). ` +
            `If none found, generate a syntactically valid value matching the format. ` +
            `Then type_text into ${bestRef} and click the blocked CTA.`,
        },
      ],
    },
  ];

  let totalToolCalls = 0; // Hard cap: 3 tool calls across all Opus turns
  let resolved = false;
  let signal = '';
  let iTokens = 0;
  let oTokens = 0;
  let calls = 0;

  // Capture initial disabled button count for unlock detection.
  // After Opus actions, we compare to see if buttons became enabled.
  let initialDisabledCount = 0;
  try {
    initialDisabledCount = (await page.evaluate(`
      (() => {
        let count = 0;
        document.querySelectorAll("button").forEach(btn => {
          if (btn.disabled || btn.getAttribute("aria-disabled") === "true") count++;
        });
        return count;
      })()
    `)) as number;
  } catch {
    /* ignore */
  }

  // Run up to MAX_OPUS_INPUT_STEPS turns, max 3 tool calls total
  for (let opusStep = 0; opusStep < MAX_OPUS_INPUT_STEPS; opusStep++) {
    vlog.log(`[OPUS_INPUT] Step ${opusStep + 1}/${MAX_OPUS_INPUT_STEPS} (${totalToolCalls}/3 tools used)`);

    // Call Opus with the INPUT UNLOCK MODE system prompt
    const tStart = Date.now();
    let opusResponse: Anthropic.Messages.Message;
    try {
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Opus input timeout')), OPUS_TIMEOUT),
      );
      opusResponse = await Promise.race([
        anthropic.messages.create({
          model: OPUS_MODEL,
          max_tokens: 1024,
          system: INPUT_UNLOCK_PROMPT,
          tools: TOOLS,
          messages: opusMessages,
        }),
        timeoutPromise,
      ]);
    } catch (err: any) {
      vlog.log(`[OPUS_INPUT] Call failed: ${err.message}`);
      break;
    }

    // Track tokens (counted toward the overall claim budget)
    calls++;
    iTokens += opusResponse.usage?.input_tokens || 0;
    oTokens += opusResponse.usage?.output_tokens || 0;
    vlog.log(
      `[OPUS_INPUT] Responded (${Date.now() - tStart}ms, ` +
        `${opusResponse.usage?.input_tokens || 0} in + ${opusResponse.usage?.output_tokens || 0} out)`,
    );

    // Log Opus response content
    for (const block of opusResponse.content) {
      if (block.type === 'text') vlog.log(`  [OPUS_INPUT text] ${block.text.slice(0, 200)}`);
      else if (block.type === 'tool_use')
        vlog.log(`  [OPUS_INPUT tool] ${block.name}(${JSON.stringify(block.input).slice(0, 200)})`);
    }

    // Add Opus assistant response to the Opus conversation
    opusMessages.push({ role: 'assistant', content: opusResponse.content });

    // Find tool calls in Opus response
    const opusToolUses = opusResponse.content.filter(
      (block): block is Anthropic.Messages.ToolUseBlock => block.type === 'tool_use',
    );

    // If Opus made no tool calls, it's done (either gave up or reported evidence via text)
    if (opusToolUses.length === 0) {
      vlog.log(`[OPUS_INPUT] No tool calls — Opus finished`);
      break;
    }

    // Execute Opus tool calls up to the 3-call budget.
    // Uses the same executeTool dispatcher — Opus has the same capabilities as Sonnet.
    // Evidence pushed here goes into the shared evidence array.
    const opusToolResults: Anthropic.Messages.ToolResultBlockParam[] = [];
    const evidenceCountBefore = evidence.length;
    const urlBefore = page.url();

    for (const toolUse of opusToolUses) {
      // Enforce the 3 tool call hard cap
      if (totalToolCalls >= 3) {
        opusToolResults.push({
          type: 'tool_result',
          tool_use_id: toolUse.id,
          content: 'Tool budget exhausted (3/3 calls used).',
        });
        continue;
      }

      totalToolCalls++;
      const result = await executeTool(
        page,
        context,
        toolUse.name,
        toolUse.input as Record<string, unknown>,
        evidence,
        latestSnapshot.refs,
        vlog,
        monitors, // Forward monitors so Opus-driven clicks get post-action probes
      );

      opusToolResults.push({ type: 'tool_result', tool_use_id: toolUse.id, content: result.text });

      // Update snapshot if tool triggered a refresh (stale-ref recovery, etc.)
      if (result.updatedSnapshot) {
        latestSnapshot = result.updatedSnapshot;
      }
    }

    // Send tool results back to Opus conversation
    opusMessages.push({ role: 'user', content: opusToolResults });

    // --- Success detection ---
    // Check if the input unlock resolved the gate by detecting:
    // 1. URL changed (navigation occurred after the action)
    // 2. Disabled button count decreased (CTAs became enabled)
    // 3. New strong evidence was emitted (clipboard capture, execution_succeeded)
    const urlAfter = page.url();
    const urlChanged = urlAfter !== urlBefore;

    // Refresh snapshot to re-check button state
    const freshSnapshot = await extractDOM(page);
    latestSnapshot = freshSnapshot;

    // Quick JS probe to count disabled buttons after Opus action
    const RECHECK_JS = `
(() => {
  const buttons = document.querySelectorAll("button");
  let disabled = 0;
  for (const btn of buttons) {
    if (btn.disabled || btn.getAttribute("aria-disabled") === "true") disabled++;
  }
  return disabled;
})()`;
    let disabledAfter = initialDisabledCount;
    try {
      disabledAfter = (await page.evaluate(RECHECK_JS)) as number;
    } catch {
      // Ignore — use original count as fallback
    }

    const buttonsEnabled = disabledAfter < initialDisabledCount;

    // Check for new strong evidence emitted during the Opus tools
    const newStrongEvidence = evidence
      .slice(evidenceCountBefore)
      .some(
        (e) => (e.stage === 'real_output_observed' || e.stage === 'execution_succeeded') && e.strength === 'strong',
      );

    if (urlChanged) {
      signal = `URL changed: ${urlBefore} → ${urlAfter}`;
      resolved = true;
    } else if (buttonsEnabled) {
      signal = `disabledButtons decreased: ${initialDisabledCount} → ${disabledAfter}`;
      resolved = true;
    } else if (newStrongEvidence) {
      signal = 'clipboard capture or execution_succeeded evidence';
      resolved = true;
    }

    if (resolved) {
      vlog.log(`[OPUS_UNLOCK_SUCCESS] signal=${signal}`);
      break;
    }

    // If we hit the tool budget, stop even if there are more steps
    if (totalToolCalls >= 3) {
      vlog.log(`[OPUS_INPUT] Tool budget exhausted (3/3) — stopping`);
      break;
    }

    // Prepare fresh visual context for the next Opus step
    if (opusStep < MAX_OPUS_INPUT_STEPS - 1) {
      const nextScreenshot = await takeScreenshot(page);

      // Strip old screenshots from Opus conversation to keep context lean
      for (const msg of opusMessages) {
        if (msg.role === 'user' && Array.isArray(msg.content)) {
          msg.content = msg.content.map((block) =>
            block.type === 'image' ? { type: 'text' as const, text: '[previous screenshot]' } : block,
          );
        }
      }

      // Add fresh screenshot + DOM for the next Opus step
      opusMessages.push({
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: nextScreenshot } },
          { type: 'text', text: `After action. URL: ${page.url()}\n\nDOM:\n${freshSnapshot.full}` },
        ],
      });
    }
  } // End Opus mini-loop

  return {
    resolved,
    signal,
    inputTokens: iTokens,
    outputTokens: oTokens,
    llmCalls: calls,
    updatedSnapshot: latestSnapshot,
  };
}

// ============================================
// isEvidenceConclusive — Early exit when proof is sufficient
// ============================================
// Checks whether the gathered evidence is already conclusive enough to skip
// remaining investigation steps and go straight to the Judge. This saves
// expensive LLM calls + screenshots when the answer is already clear.
//
// Two exit paths:
// 1. POSITIVE: Full activation pipeline reached + 2+ strong success items.
//    Two independent confirmations (toast + API, clipboard + URL, etc.) is
//    enough proof — no need to keep investigating.
// 2. NEGATIVE: 3+ negative signals with zero success evidence. The feature
//    is broken or missing — more steps won't change that.
//
// Returns false if evidence is ambiguous or insufficient (investigation continues).
function isEvidenceConclusive(evidence: EvidenceArtifact[], vlog: VerifyLogger): boolean {
  // Use existing activation state calculator from types.ts
  const activation = computeActivationState(evidence);

  // --- Positive early exit: strong proof the feature works ---
  // The full activation pipeline must be reached (capability + attempt + success).
  // Then we need >= 2 strong evidence items at success/output stages.
  //
  // Why >= 2 (not 4):
  //   Complex sites (livesuite.app) generate 5-9 strong items — 4+ worked there.
  //   But simpler sites (tns.id, mogscan.dev) only generate 1-2 strong items total
  //   and still get correctly verified. A threshold of 4 would NEVER trigger early
  //   exit for simple-but-functional sites.
  //
  //   2 strong items = 2 independent confirmations the feature works. Examples:
  //   - API 200 + success toast  (simple site)
  //   - clipboard capture + opened URL loads  (widget site)
  //   - 4xx "not found" + search input accepted  (backend validated input)
  //
  //   1 strong item alone could be ambiguous (a toast could be misleading),
  //   so we require at least 2 corroborating signals.
  if (activation.hasCapability && activation.hasAttempt && activation.hasSuccessOrRealOutput) {
    const strongSuccess = evidence.filter(
      (e) => e.strength === 'strong' && (e.stage === 'execution_succeeded' || e.stage === 'real_output_observed'),
    );

    if (strongSuccess.length >= 2) {
      vlog.log(`[EARLY_EXIT] Positive: ${strongSuccess.length} strong success items — skipping to Judge`);
      return true;
    }
  }

  // --- Negative early exit: feature is clearly broken/missing ---
  // If we have no success evidence but multiple negative signals (crash errors,
  // server 500s, dead buttons), the feature is broken or doesn't exist.
  // Current NO_PROGRESS_LIMIT only catches "nothing happening" — this catches
  // "things happening but all bad."
  const negativeCount = evidence.filter((e) => e.type === 'negative' || e.stage === 'negative').length;
  if (!activation.hasSuccessOrRealOutput && negativeCount >= 3) {
    vlog.log(`[EARLY_EXIT] Negative: ${negativeCount} negative items, no success evidence`);
    return true;
  }

  return false;
}

export async function runInvestigatorLoop(
  page: Page,
  context: BrowserContext,
  claim: VerifyClaim,
  strategy: string,
  evidence: EvidenceArtifact[],
  maxSteps: number,
  claimStartTime: number,
  existingMessages: Anthropic.Messages.MessageParam[],
  vlog: VerifyLogger,
  claimTimeout: number = CLAIM_TIMEOUT, // Dynamic time budget — passed from orchestrator
  monitors?: PageMonitors, // Ambient console + network monitors (from orchestrator)
): Promise<{
  messages: Anthropic.Messages.MessageParam[];
  guidanceRequested: boolean;
  guidanceTried: string;
  guidanceStuckReason: string;
  stepsUsed: number;
  sonnetInputTokens: number;
  sonnetOutputTokens: number;
  sonnetLlmCalls: number;
  opusUnlockInputTokens: number;
  opusUnlockOutputTokens: number;
  opusUnlockCalls: number;
  opusFallbackInputTokens: number;
  opusFallbackOutputTokens: number;
  opusFallbackCalls: number;
  authBlocked: boolean; // Whether an auth wall was detected
  authType: AuthType | null; // Type of auth wall if detected
}> {
  // Conversation history — continues from any existing messages
  const messages: Anthropic.Messages.MessageParam[] = [...existingMessages];

  // Token tracking — split by model AND purpose so the orchestrator can
  // price correctly and the log shows exactly where Opus budget went.
  // Sonnet: regular investigator steps.
  let sonnetInputTokens = 0;
  let sonnetOutputTokens = 0;
  let sonnetLlmCalls = 0;
  // Opus Input Unlock: callOpusInputUnlock mini-loop (input gate resolution).
  let opusUnlockInputTokens = 0;
  let opusUnlockOutputTokens = 0;
  let opusUnlockCalls = 0;
  // Opus Fallback: Sonnet timeout → Opus retry (same step, different model).
  let opusFallbackInputTokens = 0;
  let opusFallbackOutputTokens = 0;
  let opusFallbackCalls = 0;

  // Progress tracking for dynamic step budget
  let bonusGranted = 0;
  let noProgressCount = 0;
  let lastEvidenceCount = evidence.length;
  let lastUrl = page.url();
  let stepsUsed = 0;

  // --- Activation progress tracking ---
  // Tracks whether the Investigator is making progress toward ACTIVATING the feature
  // (not just navigating around). If it finds the capability but doesn't try to use it,
  // we auto-escalate to Opus or request_guidance after goalNoProgressCount >= 3.
  let goalNoProgressCount = 0;
  let lastActivationState: ActivationState = computeActivationState(evidence);

  // --- Input unlock state ---
  // Tracks whether Input Unlock Mode was triggered on the current URL.
  // Prevents re-entry on the same page (guardrail: max once per URL).
  let inputUnlockUsedOnUrl = ''; // URL where input unlock was last attempted
  let samePageStepCount = 0; // Consecutive steps on the same URL (for gate detection)

  // Guidance request state
  let guidanceRequested = false;
  let guidanceTried = '';
  let guidanceStuckReason = '';

  // --- Auth gate state ---
  // Tracks whether an auth wall was detected during investigation.
  // When set, the Investigator stops wasting steps and the Judge
  // renders an appropriate "auth-gated" verdict.
  let authBlocked = false;
  let authType: AuthType | null = null;

  // --- Lean context state ---
  // Tracks the current snapshot so we can detect content changes (SPA detection)
  // and provide compact refs on repeat visits instead of the full YAML tree.
  let currentSnapshot: SnapshotResult | null = null;
  let lastSnapshotUrl = ''; // URL when the last full snapshot was sent
  let lastSnapshotHash = ''; // Content hash for detecting SPA changes
  let lastEvidenceIndex = 0; // Index into evidence[] for delta tracking

  let needsScreenshot = messages.length === 0; // First message always gets a screenshot

  // Build system message with strategy
  const systemMessage = `${INVESTIGATOR_PROMPT}\n\nSTRATEGY FROM STRATEGIST:\n${strategy}\n\nCLAIM TO INVESTIGATE: ${claim.claim}\nVERIFICATION HINT: ${claim.verify}`;

  for (let step = 0; step < maxSteps + bonusGranted; step++) {
    // Check wall-clock timeout
    if (Date.now() - claimStartTime > claimTimeout) {
      vlog.log('Wall-clock timeout reached for this claim');
      break;
    }

    // --- Early exit when evidence is already conclusive ---
    // Skip expensive LLM call + screenshot if we have strong proof.
    // Minimum 3 steps ensures the LLM gets a fair chance to investigate
    // before we short-circuit to the Judge. Without this minimum, the
    // fast path (which auto-generates evidence via postActionProbe and
    // monitors in step 3) could trigger exit before the LLM even sees
    // the post-action page state.
    if (step >= 3 && isEvidenceConclusive(evidence, vlog)) {
      vlog.log(`[EARLY_EXIT] Evidence conclusive after ${step} steps — skipping to Judge`);
      break;
    }

    stepsUsed = step + 1;
    const totalBudget = maxSteps + bonusGranted;
    vlog.log(`--- Investigator step ${stepsUsed}/${totalBudget} ---`);

    // --- Build evidence context (delta + state summary) ---
    // Instead of sending the full evidence list every step, we send:
    // 1. A one-line state summary (always present — deterministic, no LLM cost)
    // 2. Only new evidence since the last step (delta)
    const evidenceState =
      evidence.length > 0
        ? `Evidence state (${evidence.length} total): ` +
          evidence.map((e) => `${e.claim_fragment}=${e.strength}`).join(', ')
        : 'Evidence state: none yet';

    // New evidence since last step
    const newEvidence = evidence.slice(lastEvidenceIndex);
    const newEvidenceText =
      newEvidence.length > 0
        ? 'New evidence:\n' +
          newEvidence
            .map(
              (e, i) =>
                `[${lastEvidenceIndex + i}] ${e.type}/${e.strength}: ${e.claim_fragment} — ${e.payload.slice(0, 80)}`,
            )
            .join('\n')
        : '';
    // Update the delta tracker for next step
    lastEvidenceIndex = evidence.length;

    // --- Compute remaining wall-clock time for this claim ---
    // The investigator needs to know how much time is left so it can
    // prioritize quick actions (activate the feature NOW) over slow ones
    // (navigate to a different page to find input data).
    const elapsedMs = Date.now() - claimStartTime;
    const remainingMs = Math.max(0, claimTimeout - elapsedMs);
    const remainingSeconds = Math.round(remainingMs / 1000);

    // If time is low (under 30s), append an urgency note to the step header.
    // This tells the investigator to report evidence immediately instead of
    // starting a new multi-step exploration that will get cut off by timeout.
    const timeNote =
      remainingSeconds <= 30
        ? ` | TIME LOW (${remainingSeconds}s left) — report evidence NOW, do not start new exploration`
        : ` | ${remainingSeconds}s remaining`;

    // --- Build the user message for this step ---
    if (needsScreenshot) {
      // Take a fresh screenshot and aria snapshot
      const [screenshot, snapshot] = await Promise.all([takeScreenshot(page), extractDOM(page)]);
      currentSnapshot = snapshot;

      // Detect whether this is a new page or content changed
      const currentUrl = page.url();
      const urlChanged = currentUrl !== lastSnapshotUrl;
      const contentChanged = snapshot.hash !== lastSnapshotHash;

      // Log snapshot info for debugging
      const snapshotChars = snapshot.full.length;
      const isTruncated = snapshot.full.includes('[... truncated');
      vlog.log(
        `Aria snapshot: ${snapshotChars} chars, ${snapshot.refs.size} interactive refs, hash=${snapshot.hash}${isTruncated ? ' (TRUNCATED)' : ''}`,
      );
      vlog.log(`URL changed: ${urlChanged}, content changed: ${contentChanged}`);

      // Update tracking for next comparison
      lastSnapshotUrl = currentUrl;
      lastSnapshotHash = snapshot.hash;

      // Strip old screenshots to keep context lean
      for (const msg of messages) {
        if (msg.role === 'user' && Array.isArray(msg.content)) {
          msg.content = msg.content.map((block) =>
            block.type === 'image' ? { type: 'text' as const, text: '[previous screenshot]' } : block,
          );
        }
      }

      // Decide: full annotated snapshot (new page / content change) vs compact JSON refs
      let userText: string;
      if (urlChanged || contentChanged) {
        // New page or SPA content change → full annotated YAML with [ref=@eN] markers
        // This gives the LLM the full DOM tree to understand the page structure.
        userText = `Step ${stepsUsed}/${totalBudget}${timeNote}\nURL: ${currentUrl}\n\nDOM:\n${snapshot.full}\n\n${evidenceState}`;
        if (newEvidenceText) userText += `\n${newEvidenceText}`;
      } else {
        // Same page, same content → compact JSON refs (much cheaper)
        // The LLM already saw the full DOM — just remind it of the interactive elements.
        userText = `Step ${stepsUsed}/${totalBudget}${timeNote}\nURL: ${currentUrl}\n\nInteractive elements:\n${JSON.stringify(snapshot.compactJSON)}\n\n${evidenceState}`;
        if (newEvidenceText) userText += `\n${newEvidenceText}`;
      }

      messages.push({
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: screenshot } },
          { type: 'text', text: userText },
        ],
      });
    } else {
      // Non-visual tool was used — no DOM, no screenshot needed
      let userText = `Step ${stepsUsed}/${totalBudget}${timeNote} (page unchanged)\n\n${evidenceState}`;
      if (newEvidenceText) userText += `\n${newEvidenceText}`;
      messages.push({ role: 'user', content: userText });
    }

    // Call Sonnet (with Opus fallback on timeout)
    // If Sonnet times out, retry the same step once with Opus (longer timeout).
    // If Opus also fails or there isn't enough time left, end the run.
    // usedOpusFallback tracks which model responded so tokens go to the right bucket.
    //
    // Adaptive timeout: large snapshots (>4000 chars) get 45s instead of 30s
    // because they produce bigger payloads that take longer for the model to process.
    const snapshotSize = currentSnapshot?.full.length ?? 0;
    const adaptiveStepTimeout = snapshotSize > LARGE_SNAPSHOT_THRESHOLD ? 45_000 : STEP_TIMEOUT;
    const tApiStart = Date.now();
    let response!: Anthropic.Messages.Message; // Definite assignment — all paths assign or break
    let usedOpusFallback = false; // Set to true when Opus handles a Sonnet timeout
    try {
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Sonnet timeout')), adaptiveStepTimeout),
      );
      response = await Promise.race([
        anthropic.messages.create({
          model: SONNET_MODEL,
          max_tokens: 1024,
          system: systemMessage,
          tools: TOOLS,
          messages,
        }),
        timeoutPromise,
      ]);
    } catch (err: any) {
      // --- Sonnet timeout → Opus retry (D) ---
      // If Sonnet timed out, retry this exact step with Opus.
      // Opus uses the same system prompt, tools, and conversation history.
      if (err.message === 'Sonnet timeout') {
        // Short-circuit: check if enough claim time remains for an Opus call.
        // If not, skip Opus and proceed to Judge with current evidence.
        const claimRemainingMs = claimTimeout - (Date.now() - claimStartTime);
        if (claimRemainingMs < OPUS_TIMEOUT) {
          vlog.log(
            `[SONNET_TIMEOUT] skipping Opus fallback — only ${Math.round(claimRemainingMs / 1000)}s remaining (need ${OPUS_TIMEOUT / 1000}s)`,
          );
          break; // Proceed to Judge with current evidence
        }

        vlog.log(`[SONNET_TIMEOUT] retrying with Opus (${Math.round(claimRemainingMs / 1000)}s remaining)`);
        try {
          const opusTimeoutPromise = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Opus timeout')), OPUS_TIMEOUT),
          );
          response = await Promise.race([
            anthropic.messages.create({
              model: OPUS_MODEL,
              max_tokens: 1024,
              system: systemMessage,
              tools: TOOLS,
              messages,
            }),
            opusTimeoutPromise,
          ]);
          usedOpusFallback = true; // Route tokens to Opus counters below
          vlog.log(`[SONNET_TIMEOUT] Opus succeeded (${Date.now() - tApiStart}ms)`);
        } catch (opusErr: any) {
          vlog.log(`[SONNET_TIMEOUT] Opus also failed: ${opusErr.message}`);
          break;
        }
      } else {
        vlog.log(`Sonnet call failed: ${err.message}`);
        break;
      }
    }

    // Route tokens to the correct model bucket.
    // usedOpusFallback is true when Sonnet timed out and Opus handled the step.
    if (usedOpusFallback) {
      opusFallbackCalls++;
      opusFallbackInputTokens += response.usage?.input_tokens || 0;
      opusFallbackOutputTokens += response.usage?.output_tokens || 0;
    } else {
      sonnetLlmCalls++;
      sonnetInputTokens += response.usage?.input_tokens || 0;
      sonnetOutputTokens += response.usage?.output_tokens || 0;
    }
    vlog.log(
      `LLM responded (${Date.now() - tApiStart}ms, ${response.usage?.input_tokens || 0} in + ${response.usage?.output_tokens || 0} out)`,
    );

    // Log response
    for (const block of response.content) {
      if (block.type === 'text') vlog.log(`  [text] ${block.text.slice(0, 200)}`);
      else if (block.type === 'tool_use')
        vlog.log(`  [tool] ${block.name}(${JSON.stringify(block.input).slice(0, 200)})`);
    }

    // Add assistant response to conversation
    messages.push({ role: 'assistant', content: response.content });

    // Find tool calls
    const toolUses = response.content.filter(
      (block): block is Anthropic.Messages.ToolUseBlock => block.type === 'tool_use',
    );

    if (toolUses.length === 0) {
      vlog.log('No tool calls — nudging agent');
      messages.push({ role: 'user', content: 'Please use one of the available tools to continue your investigation.' });
      needsScreenshot = true;
      noProgressCount++;
      if (noProgressCount >= NO_PROGRESS_LIMIT) {
        vlog.log(`No progress for ${NO_PROGRESS_LIMIT} consecutive steps — stopping`);
        break;
      }
      continue;
    }

    // Execute tool calls — pass the current refMap so click/typeText can resolve @eN refs
    const toolResults: Anthropic.Messages.ToolResultBlockParam[] = [];
    let anyVisualTool = false;
    // Track whether any non-visual tool (run_javascript, http_request, etc.) executed
    // successfully this step. Used by checkProgress() to prevent the NO_PROGRESS_LIMIT
    // from killing runs where the agent is actively investigating via JS probes / API calls.
    let nonVisualToolSucceeded = false;

    for (const toolUse of toolUses) {
      const result = await executeTool(
        page,
        context,
        toolUse.name,
        toolUse.input as Record<string, unknown>,
        evidence,
        currentSnapshot?.refs ?? new Map(),
        vlog,
        monitors,
      );

      toolResults.push({ type: 'tool_result', tool_use_id: toolUse.id, content: result.text });

      if (!NON_VISUAL_TOOLS.has(toolUse.name)) anyVisualTool = true;

      // Track non-visual tool success — if run_javascript / http_request / etc.
      // returned a non-error result, count it as progress so the agent isn't killed
      // by NO_PROGRESS_LIMIT while actively probing APIs or JS bundles.
      if (NON_VISUAL_TOOLS.has(toolUse.name) && isSuccessfulToolResult(result.text)) {
        nonVisualToolSucceeded = true;
      }

      // If any tool returned an updated snapshot (snapshot_interactive, or stale-ref
      // recovery in click/type_text), update our snapshot state so subsequent steps
      // use the fresh refs and content hash.
      if (result.updatedSnapshot) {
        currentSnapshot = result.updatedSnapshot;
        lastSnapshotHash = result.updatedSnapshot.hash;
        lastSnapshotUrl = page.url();
        vlog.log(`Snapshot refreshed via ${toolUse.name} (hash=${result.updatedSnapshot.hash})`);
      }

      if (result.guidanceRequested) {
        guidanceRequested = true;
        guidanceTried = ((toolUse.input as Record<string, unknown>).tried as string) || '';
        guidanceStuckReason = ((toolUse.input as Record<string, unknown>).stuck_reason as string) || '';
      }
    }

    // Send tool results back
    messages.push({ role: 'user', content: toolResults });
    needsScreenshot = anyVisualTool;

    // Track progress
    const currentUrl = page.url();
    const currentEvidenceCount = evidence.length;

    // Track consecutive steps on the same URL (used by input gate detection).
    // Reset when the URL changes — distinct from noProgressCount which tracks
    // lack of URL+evidence changes together.
    if (currentUrl === lastUrl) {
      samePageStepCount++;
    } else {
      samePageStepCount = 0;
    }

    if (checkProgress(currentUrl, lastUrl, currentEvidenceCount, lastEvidenceCount, nonVisualToolSucceeded)) {
      // Progress made — reset counter, grant bonus steps
      noProgressCount = 0;
      lastUrl = currentUrl;
      lastEvidenceCount = currentEvidenceCount;

      if (bonusGranted < MAX_BONUS) {
        bonusGranted = Math.min(bonusGranted + BONUS_BATCH, MAX_BONUS);
        vlog.log(`Progress detected — bonus steps granted (total budget now: ${maxSteps + bonusGranted})`);
      }
    } else {
      noProgressCount++;
      if (noProgressCount >= NO_PROGRESS_LIMIT) {
        vlog.log(`No progress for ${NO_PROGRESS_LIMIT} consecutive steps — stopping`);
        break;
      }
    }

    // --- Activation progress tracking ---
    // Check if the Investigator is making progress toward ACTIVATING the feature,
    // not just navigating around. If it found the capability (hasCapability=true)
    // but hasn't tried to use it (hasAttempt=false) for 3+ steps, auto-escalate.
    const currentActivation = computeActivationState(evidence);

    // Check if any activation boolean newly flipped (= real goal progress)
    const goalProgress =
      (currentActivation.hasCapability && !lastActivationState.hasCapability) ||
      (currentActivation.hasAttempt && !lastActivationState.hasAttempt) ||
      (currentActivation.hasSuccessOrRealOutput && !lastActivationState.hasSuccessOrRealOutput);

    if (goalProgress) {
      // Reset goal stall counter — we made activation progress
      goalNoProgressCount = 0;
      vlog.log(
        `Activation progress: capability=${currentActivation.hasCapability} attempt=${currentActivation.hasAttempt} success=${currentActivation.hasSuccessOrRealOutput}`,
      );
    } else {
      goalNoProgressCount++;
    }

    // Update for next step comparison
    lastActivationState = currentActivation;

    // --- Auth gate detection ---
    // Check if the page has an auth wall (login, wallet connect, paywall).
    // When detected: auto-emit evidence, stop wasting steps (early-stop),
    // and let the Judge render a clean "auth-gated" verdict.
    // Skip if auth automation is enabled and this auth type is supported.
    if (!authBlocked && !guidanceRequested) {
      const authGate = await detectAuthGate(page, evidence, vlog);
      if (authGate.detected) {
        // Check if we should attempt auth (future extension point)
        const canAutoAuth = AUTH_ENABLED && AUTH_TYPES_ALLOWED.includes(authGate.authType);
        if (!canAutoAuth) {
          authBlocked = true;
          authType = authGate.authType;

          // Auto-emit evidence: feature UI exists but requires authentication
          evidence.push({
            type: 'ui',
            stage: 'interaction_possible',
            claim_fragment: claim.claim,
            location: page.url(),
            payload: `Auth gate detected: "${authGate.trigger}". Auth type: ${authGate.authType}. Feature UI exists but requires authentication.`,
            strength: 'medium',
          });

          // Set noProgressCount high so the agent gets at most 1 more step
          // before stopping. Don't waste steps trying to log in.
          noProgressCount = NO_PROGRESS_LIMIT - 1;
          vlog.log(`[AUTH_GATE] early-stop triggered — noProgressCount set to ${noProgressCount}`);
        }
      }
    }

    // --- Input gate detection + deterministic resolution + Opus fallback ---
    // New pipeline: detect → classify → resolve (deterministic) → type + click →
    // verify unlock. Only falls back to Opus if deterministic resolution fails.
    if (!guidanceRequested && !authBlocked && inputUnlockUsedOnUrl !== currentUrl) {
      // Run deterministic input gate detection (no LLM calls — snapshot + JS probe)
      const gate = await detectInputGate(page, currentSnapshot, samePageStepCount, vlog);

      if (gate.detected && gate.textboxRef) {
        // Mark this URL as having been input-unlocked (prevents re-entry on same URL)
        inputUnlockUsedOnUrl = currentUrl;

        // Track evidence count before the fast path so we can later tell the LLM
        // exactly what evidence was captured during the deterministic actions.
        const preGateEvidenceCount = evidence.length;

        // --- Deterministic resolution: find value to type without LLM ---
        const resolution = await resolveValue(page, gate, vlog);

        if (resolution) {
          // Capture pre-unlock state BEFORE typing (for unlock verification).
          // We track disabled button count AND toast/alert count so we can
          // detect changes caused by our actions (not pre-existing elements).
          let preDisabledCount = 0;
          try {
            preDisabledCount = (await page.evaluate(`
              (() => {
                let count = 0;
                document.querySelectorAll("button").forEach(btn => {
                  if (btn.disabled || btn.getAttribute("aria-disabled") === "true") count++;
                });
                return count;
              })()
            `)) as number;
          } catch {
            /* ignore */
          }
          const preToastCount = await capturePreUnlockState(page);
          const preUrl = page.url();

          // Execute type_text deterministically — no LLM call needed
          vlog.log(
            `[FAST_PATH] deterministic action: type_text ${gate.textboxRef} value="${resolution.value.slice(0, 40)}..."`,
          );
          const typeResult = await executeTool(
            page,
            context,
            'type_text',
            { ref: gate.textboxRef, text: resolution.value },
            evidence,
            currentSnapshot?.refs ?? new Map(),
            vlog,
            monitors,
          );

          // If type succeeded, click buttons in order: submit first (if present), then CTA.
          // Many input-gated UIs have a two-step flow: Type value → Click "Set Token" →
          // Disabled CTAs (Copy URL, Generate, etc.) become enabled.
          const typeSucceeded = !typeResult.text.startsWith('Error:') && !typeResult.text.startsWith('Could not find');

          if (typeSucceeded && resolution.submitRef) {
            // Step 1: Click the intermediate submit button (e.g., "Set Token")
            vlog.log(
              `[FAST_PATH] deterministic action: click submit ${resolution.submitRef} ("${resolution.submitLabel}")`,
            );
            const submitResult = await executeTool(
              page,
              context,
              'click',
              { ref: resolution.submitRef },
              evidence,
              currentSnapshot?.refs ?? new Map(),
              vlog,
              monitors,
            );

            // Update snapshot after submit click
            if (submitResult.updatedSnapshot) {
              currentSnapshot = submitResult.updatedSnapshot;
              lastSnapshotHash = submitResult.updatedSnapshot.hash;
              lastSnapshotUrl = page.url();
            }

            // Small delay to let the UI react to the submit (enable CTAs, update URL, etc.)
            await page.waitForTimeout(500);
          }

          if (typeSucceeded && resolution.ctaRef) {
            // Step 2: Click the final CTA button (e.g., "Copy URL")
            // If submit was clicked first, the CTA should now be enabled.
            vlog.log(`[FAST_PATH] deterministic action: click CTA ${resolution.ctaRef} ("${resolution.ctaLabel}")`);
            const clickResult = await executeTool(
              page,
              context,
              'click',
              { ref: resolution.ctaRef },
              evidence,
              currentSnapshot?.refs ?? new Map(),
              vlog,
              monitors,
            );

            // Update snapshot if click returned one (stale-ref recovery)
            if (clickResult.updatedSnapshot) {
              currentSnapshot = clickResult.updatedSnapshot;
              lastSnapshotHash = clickResult.updatedSnapshot.hash;
              lastSnapshotUrl = page.url();
            }
          }

          // Verify the unlock succeeded (disabled buttons dropped, URL changed, or NEW toast)
          const unlocked = await verifyUnlock(page, preDisabledCount, preUrl, preToastCount, vlog);

          if (unlocked) {
            // Success — update activation state and continue with Sonnet
            const postActivation = computeActivationState(evidence);
            lastActivationState = postActivation;
            goalNoProgressCount = 0;
            vlog.log(`[INPUT_GATE] deterministic unlock succeeded (source=${resolution.source})`);
          } else if (resolution.source !== 'llm') {
            // Deterministic resolution didn't work — fall back to Opus
            vlog.log(`[INPUT_GATE] deterministic unlock failed — falling back to Opus`);
            const unlockResult = await callOpusInputUnlock(
              page,
              context,
              claim,
              evidence,
              currentSnapshot!,
              gate,
              vlog,
              monitors,
            );

            // Track Opus tokens
            opusUnlockInputTokens += unlockResult.inputTokens;
            opusUnlockOutputTokens += unlockResult.outputTokens;
            opusUnlockCalls += unlockResult.llmCalls;

            // Update snapshot from Opus actions
            currentSnapshot = unlockResult.updatedSnapshot;
            lastSnapshotHash = unlockResult.updatedSnapshot.hash;
            lastSnapshotUrl = page.url();

            if (unlockResult.resolved) {
              const postActivation = computeActivationState(evidence);
              lastActivationState = postActivation;
              goalNoProgressCount = 0;

              // Context injection for Opus path — same purpose as the deterministic
              // fast path injection below. Without this, the LLM doesn't know what
              // Opus did and may redo the same actions.
              const opusEvidence = evidence.slice(preGateEvidenceCount);
              const opusEvidenceSummary =
                opusEvidence.length > 0
                  ? opusEvidence.map((e) => `- [${e.stage}] ${e.claim_fragment}: ${e.payload.slice(0, 120)}`).join('\n')
                  : '- No output evidence captured yet';

              messages.push({
                role: 'user',
                content: [
                  '[INPUT GATE RESOLVED VIA OPUS — do not repeat these actions]',
                  `Input field "${gate.textboxName}" was filled and submitted.`,
                  '',
                  'Evidence captured:',
                  opusEvidenceSummary,
                  '',
                  'Continue verifying from the current page state.',
                  '- If a URL was copied, open it and check that real content is displayed',
                  '- If output appeared on the page, confirm it contains actual data',
                  '- Report final evidence based on what you observe',
                ].join('\n'),
              });
              vlog.log(`[OPUS_PATH] injected context message for LLM (${opusEvidence.length} evidence items)`);
            }
          }

          // --- Context injection: tell the LLM what the fast path did ---
          // Without this, the LLM sees the post-unlock state but has no idea
          // the fast path already typed a value, clicked submit, and clicked the CTA.
          // It would redo all of those actions, wasting 3-4 steps and ~$0.20.
          //
          // We capture evidence emitted during the fast path (clipboard captures,
          // post-action probe results) and include them in the summary so the LLM
          // knows exactly what outputs were already observed.
          const fastPathEvidence = evidence.slice(preGateEvidenceCount);
          const evidenceSummary =
            fastPathEvidence.length > 0
              ? fastPathEvidence.map((e) => `- [${e.stage}] ${e.claim_fragment}: ${e.payload.slice(0, 120)}`).join('\n')
              : '- No output evidence captured yet';

          // Build action summary lines (generic — no site-specific terms)
          const actionLines: string[] = [
            `Typed "${resolution.value.slice(0, 50)}" into "${gate.textboxName}" (${gate.textboxRef})`,
          ];
          if (resolution.submitRef) {
            actionLines.push(`Clicked "${resolution.submitLabel}" (${resolution.submitRef}) — value submitted`);
          }
          if (resolution.ctaRef) {
            actionLines.push(`Clicked "${resolution.ctaLabel}" (${resolution.ctaRef})`);
          }
          actionLines.push(
            unlocked
              ? 'Result: UI unlocked (disabled buttons are now enabled)'
              : 'Result: Unlock not confirmed (buttons may still be disabled)',
          );

          const fastPathMessage = [
            '[DETERMINISTIC ACTIONS COMPLETED — do not repeat]',
            ...actionLines.map((line, i) => `${i + 1}. ${line}`),
            '',
            'Evidence captured during these actions:',
            evidenceSummary,
            '',
            'Continue from the current page state. Focus on VERIFYING the output:',
            '- If a URL was copied, open it and check that real content is displayed',
            '- If output appeared on the page, confirm it contains actual data',
            '- Report final evidence based on what you observe',
          ].join('\n');

          messages.push({ role: 'user', content: fastPathMessage });
          vlog.log(`[FAST_PATH] injected context message for LLM (${fastPathEvidence.length} evidence items)`);

          // Take fresh snapshot so Sonnet sees the post-unlock state
          needsScreenshot = true;
          lastSnapshotHash = ''; // Force full DOM on next step
          continue; // Skip to next main loop iteration
        }
      }
    }

    // Auto-escalate if the agent is stuck: found the feature but can't figure out
    // how to activate it. This triggers request_guidance so the orchestrator
    // can consult Opus for creative strategies.
    if (
      goalNoProgressCount >= 3 &&
      currentActivation.hasCapability &&
      !currentActivation.hasAttempt &&
      !guidanceRequested
    ) {
      vlog.log('Activation stall: capability found but no execution attempt after 3 steps — auto-requesting guidance');
      guidanceRequested = true;
      guidanceTried =
        'Found feature UI/capability but unable to activate — tried navigating and inspecting but no execution attempted';
      guidanceStuckReason =
        'Feature page found but cannot determine how to trigger/test the feature with available inputs';
      break;
    }

    // If guidance was requested, break out to let the orchestrator handle it
    if (guidanceRequested) {
      vlog.log('Guidance requested — breaking to escalate to Opus');
      break;
    }
  }

  return {
    messages,
    guidanceRequested,
    guidanceTried,
    guidanceStuckReason,
    stepsUsed,
    sonnetInputTokens,
    sonnetOutputTokens,
    sonnetLlmCalls,
    opusUnlockInputTokens,
    opusUnlockOutputTokens,
    opusUnlockCalls,
    opusFallbackInputTokens,
    opusFallbackOutputTokens,
    opusFallbackCalls,
    authBlocked,
    authType,
  };
}
