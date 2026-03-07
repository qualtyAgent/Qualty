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

import Anthropic from '@anthropic-ai/sdk';
import type { LangfuseSpanClient } from 'langfuse';
import { BrowserContext, Page } from 'playwright';

import { MetricsRecorder } from '../../infrastructure/metrics/metrics';
import { INPUT_UNLOCK_PROMPT, INVESTIGATOR_PROMPT } from './agents';
import { classifyClaimTypes } from './claimClassifier';
import {
  AUTH_ENABLED,
  AUTH_TYPES_ALLOWED,
  BONUS_BATCH,
  CLAIM_TIMEOUT,
  LARGE_SNAPSHOT_THRESHOLD,
  MAX_BONUS,
  MAX_OPUS_INPUT_STEPS,
  NO_PROGRESS_LIMIT,
  OPUS_FALLBACK_MIN_REMAINING_MS,
  OPUS_INPUT_UNLOCK_TEMPERATURE,
  OPUS_INVESTIGATOR_TEMPERATURE,
  OPUS_MODEL,
  OPUS_TIMEOUT,
  PRUNE_KEEP_RECENT,
  PRUNE_REMOVE_AFTER,
  PRUNE_SHRINK_AFTER,
  SONNET_INVESTIGATOR_TEMPERATURE,
  SONNET_MODEL,
  STEP_TIMEOUT,
} from './config';
// LLM scheduler — all API calls go through this for rate limiting
import { LLMScheduler } from './llmScheduler';
// Logger — VLog interface accepted so both VerifyLogger and ClaimLogger work
import { VLog } from './logger';
// Cross-claim discovery bus — sibling claims share budget blocks
import { formatSiblingDiscoveries, SharedDiscovery } from './sharedDiscovery';
import { executeTool, WalletToolContext } from './tools/executeTool';
import { TOOLS } from './tools/registry';
import { VerifyTracer } from './tracer';
import { ActivationState, computeActivationState, EvidenceArtifact, ExtractedClaim, SnapshotResult } from './types';
import { AuthType, detectAuthGate } from './utils/authGate';
import { buildConsentGateFallbackCode, detectConsentGate, verifyConsentGateUnlock } from './utils/consentGate';
import { extractDOM } from './utils/domSummary';
import {
  capturePreUnlockState,
  detectInputGate,
  InputGateDetection,
  InputGateResolution,
  resolveValue,
  verifyUnlock,
} from './utils/inputGate';
import { PageMonitors } from './utils/pageMonitors';
import { checkProgress, isSuccessfulToolResult, NON_VISUAL_TOOLS } from './utils/progress';
import { takeScreenshot } from './utils/screenshot';
import type { DrainReport } from './wallet';

const TRANSACTIONAL_CLAIM_PATTERN =
  /\b(buy|buying|purchase|purchasing|ticket|swap|stake|staking|mint|deposit|withdraw|trade|sell|launch|launchpad)\b/i;

function clipText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)} ... [truncated ${text.length - maxChars} chars]`;
}

function formatPrimitive(value: string | number | boolean | null): string {
  if (typeof value === 'string') return `"${clipText(value.replace(/\s+/g, ' ').trim(), 180)}"`;
  return String(value);
}

function formatValueHuman(value: unknown, depth: number = 0): string {
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return formatPrimitive(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    if (depth >= 1) return `[${value.length} items]`;
    const preview = value.slice(0, 4).map((item) => formatValueHuman(item, depth + 1));
    if (value.length > 4) preview.push('...');
    return `[${preview.join(', ')}]`;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj);
    if (keys.length === 0) return '{}';
    if (depth >= 1) return `{${keys.slice(0, 6).join(', ')}${keys.length > 6 ? ', ...' : ''}}`;
    const pairs = keys.slice(0, 8).map((key) => `${key}=${formatValueHuman(obj[key], depth + 1)}`);
    if (keys.length > 8) pairs.push('...');
    return pairs.join(', ');
  }
  return String(value);
}

function formatToolInputHuman(input: Record<string, unknown>): string {
  const keys = Object.keys(input);
  if (keys.length === 0) return '(no arguments)';
  return keys.map((key) => `${key}=${formatValueHuman(input[key])}`).join(', ');
}

function logResponseBlocksHuman(
  vlog: VLog,
  heading: string,
  blocks: Anthropic.Messages.ContentBlock[],
  maxReasoningChars: number = 6000,
): void {
  vlog.human(`${heading}:`);
  let reasoningCount = 0;
  let actionCount = 0;
  for (const block of blocks) {
    if (block.type === 'text') {
      reasoningCount++;
      vlog.human(`Reasoning ${reasoningCount}: ${clipText(block.text, maxReasoningChars)}`);
      continue;
    }
    if (block.type === 'tool_use') {
      actionCount++;
      const args = formatToolInputHuman(block.input as Record<string, unknown>);
      vlog.human(`Action ${actionCount}: ${block.name}(${args})`);
      continue;
    }
    vlog.human(`Block: ${block.type}`);
  }
  if (blocks.length === 0) {
    vlog.human('No response blocks.');
  }
}

function formatMessageForTranscript(message: Anthropic.Messages.MessageParam): string {
  const role = message.role;
  if (typeof message.content === 'string') {
    return `[role=${role}]\n${message.content}`;
  }

  const blocks = message.content as Array<any>;
  const rendered = blocks.map((block, idx) => {
    if (block.type === 'text') {
      return `[${idx}] text\n${block.text ?? ''}`;
    }
    if (block.type === 'image') {
      const mediaType = block.source?.media_type ?? 'unknown';
      const base64Size = typeof block.source?.data === 'string' ? block.source.data.length : 0;
      return `[${idx}] image (omitted) media=${mediaType} base64_chars=${base64Size}`;
    }
    if (block.type === 'tool_use') {
      return `[${idx}] tool_use name=${block.name} id=${block.id}\n${JSON.stringify(block.input)}`;
    }
    if (block.type === 'tool_result') {
      const content = typeof block.content === 'string' ? block.content : JSON.stringify(block.content);
      return `[${idx}] tool_result tool_use_id=${block.tool_use_id}\n${content}`;
    }
    return `[${idx}] ${block.type}\n${JSON.stringify(block)}`;
  });

  return `[role=${role}] blocks=${blocks.length}\n${rendered.join('\n\n')}`;
}

function buildEvidenceStateSummary(evidence: EvidenceArtifact[]): string {
  if (evidence.length === 0) return 'Evidence state: none yet';

  const stageCount = {
    capability_detected: 0,
    interaction_possible: 0,
    execution_attempted: 0,
    execution_succeeded: 0,
    real_output_observed: 0,
    negative: 0,
  };
  for (const item of evidence) {
    stageCount[item.stage]++;
  }

  const activation = computeActivationState(evidence);
  const latestWindow = evidence.slice(-3);
  const latestStart = Math.max(0, evidence.length - latestWindow.length);
  const latest = latestWindow
    .map((item, idx) => `- [${latestStart + idx}] ${item.stage}/${item.strength}: ${clipText(item.payload, 120)}`)
    .join('\n');

  return (
    `Evidence state: total=${evidence.length}` +
    ` | capability=${stageCount.capability_detected}` +
    ` interaction=${stageCount.interaction_possible}` +
    ` attempted=${stageCount.execution_attempted}` +
    ` success=${stageCount.execution_succeeded}` +
    ` real_output=${stageCount.real_output_observed}` +
    ` negative=${stageCount.negative}` +
    `\nActivation: capability=${activation.hasCapability} ` +
    `attempt=${activation.hasAttempt} success=${activation.hasSuccessOrRealOutput}` +
    `\nRecent evidence:\n${latest}`
  );
}

function buildExecutionPriorityDirective(claim: ExtractedClaim): string {
  const text = `${claim.claim} ${claim.passCondition}`;
  const isTransactional = TRANSACTIONAL_CLAIM_PATTERN.test(text);
  if (!isTransactional) return '';

  return `EXECUTION PRIORITY (deterministic):
- This claim is transaction-oriented; reach FIRST execution_attempted quickly.
- Preferred path: connect wallet (if needed) -> trigger primary buy/swap/ticket action -> observe concrete state change.
- Avoid informational surfaces (FAQ/docs/how-it-works/chat) before first execution \
attempt unless they are the only route.
- If blocker text appears (PURGED, round ended, sold out, paused, maintenance, closed), \
treat it as a blocker candidate first.
- Do at least one concrete execution attempt (connect + main CTA) before final negative conclusion.
- Only mark negative when blocker state persists after attempts and no executable path/output is observed.`;
}

export type InvestigatorStopReason =
  | 'step_budget_exhausted'
  | 'claim_timeout'
  | 'evidence_conclusive'
  | 'no_progress'
  | 'drain_detected'
  | 'guidance_requested'
  | 'activation_stall_guidance'
  | 'llm_error'
  | 'sonnet_timeout_no_opus_time'
  | 'sonnet_timeout_opus_disabled'
  | 'sonnet_timeout_no_evidence'
  | 'sonnet_timeout_opus_failed'
  | 'agent_requested_stop';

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
  claim: ExtractedClaim,
  evidence: EvidenceArtifact[],
  gate: InputGateDetection,
  vlog: VLog,
  scheduler: LLMScheduler, // Centralized LLM gateway — all API calls go through this
  monitors?: PageMonitors, // Ambient console + network monitors — forwarded to executeTool for post-action probes
  walletContext?: WalletToolContext, // Wallet session — forwarded to executeTool for wallet tool dispatch
  tracer?: VerifyTracer | null,
  stepSpan?: LangfuseSpanClient,
  investigatorStep?: number,
): Promise<{
  resolved: boolean; // Whether the gate was unblocked
  signal: string; // What success signal was detected
  inputTokens: number;
  outputTokens: number;
  llmCalls: number;
  updatedSnapshot: SnapshotResult; // Latest snapshot after Opus actions
  drainDetected: boolean; // Whether a drain was detected during Opus tool calls (Phase 8)
  drainReport?: DrainReport; // The drain report — only present when drainDetected is true
}> {
  // Map from new InputGateDetection fields to what Opus needs:
  // textboxRef is the best ref (was textboxRefs[0] in old type)
  const bestRef = gate.textboxRef || gate.allTextboxRefs[0];
  const ctaLabels = gate.disabledCtaLabels.join(', ');

  vlog.log(`[ESCALATE_OPUS_INPUT] using ref=${bestRef}`);
  vlog.humanSection('OPUS INPUT UNLOCK');
  vlog.human(`Claim: ${claim.claim}`);
  vlog.human(`URL: ${page.url()}`);
  vlog.human(`Input ref: ${bestRef}`);
  vlog.human(`Blocked CTAs: ${ctaLabels || 'none'}`);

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
  vlog.log(`[OPUS_INPUT_PROMPT_INIT]\n${formatMessageForTranscript(opusMessages[0])}`);

  let totalToolCalls = 0; // Hard cap: 3 tool calls across all Opus turns
  let resolved = false;
  let signal = '';
  let opusDrainDetected = false; // Phase 8: set when drain detected during Opus tool calls
  let opusDrainReport: DrainReport | undefined; // Phase 8: the drain report from the tool result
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
    vlog.humanSection(`OPUS INPUT STEP ${opusStep + 1}/${MAX_OPUS_INPUT_STEPS}`);
    vlog.human(`Tools used so far: ${totalToolCalls}/3`);
    const latestOpusMessage = opusMessages[opusMessages.length - 1];
    if (latestOpusMessage) {
      vlog.log(`[OPUS_INPUT_PROMPT_LAST_MESSAGE]\n${formatMessageForTranscript(latestOpusMessage)}`);
    }

    // Call Opus with the INPUT UNLOCK MODE system prompt
    const tStart = Date.now();
    let opusResponse: Anthropic.Messages.Message;
    const opusGeneration =
      tracer && stepSpan
        ? tracer.generation(stepSpan, `opus-input-unlock-${investigatorStep ?? 'x'}-turn-${opusStep + 1}`, OPUS_MODEL, {
            input: {
              systemPrompt: INPUT_UNLOCK_PROMPT,
              messages: opusMessages,
              context: {
                claim: claim.claim,
                passCondition: claim.passCondition,
                pageUrl: page.url(),
                gate: {
                  bestRef,
                  textboxName: gate.textboxName,
                  disabledCtaLabels: gate.disabledCtaLabels,
                },
                opusStep: opusStep + 1,
                totalSteps: MAX_OPUS_INPUT_STEPS,
                totalToolCallsUsed: totalToolCalls,
              },
            },
            metadata: { stage: 'opus-input-unlock' },
          })
        : undefined;
    try {
      // Queue-aware timeout: timeoutMs starts when the call is dispatched,
      // not while waiting in the scheduler queue.
      opusResponse = await scheduler.call({
        model: OPUS_MODEL,
        max_tokens: 1024,
        temperature: OPUS_INPUT_UNLOCK_TEMPERATURE,
        system: INPUT_UNLOCK_PROMPT,
        tools: TOOLS,
        messages: opusMessages,
        timeoutMs: OPUS_TIMEOUT,
        label: 'opus-input-unlock',
      });
    } catch (err: any) {
      const errorMessage = err?.message || String(err);
      vlog.log(`[OPUS_INPUT] Call failed: ${errorMessage}`);
      opusGeneration?.end({
        output: { error: errorMessage },
        model: OPUS_MODEL,
      });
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
    vlog.human(
      `Opus responded in ${Date.now() - tStart}ms ` +
        `(${opusResponse.usage?.input_tokens || 0} in + ${opusResponse.usage?.output_tokens || 0} out)`,
    );

    // Log Opus response content (full transcript + compact preview)
    vlog.log(`[OPUS_INPUT_RESPONSE_RAW] step=${opusStep + 1} blocks=${opusResponse.content.length}`);
    for (const block of opusResponse.content) {
      if (block.type === 'text') {
        vlog.log(`[OPUS_INPUT_RESPONSE_TEXT]\n${block.text}`);
      } else if (block.type === 'tool_use') {
        vlog.log(`[OPUS_INPUT_RESPONSE_TOOL] ${block.name}\n${JSON.stringify(block.input)}`);
      }
    }
    // Compact preview (kept for quick scanning).
    for (const block of opusResponse.content) {
      if (block.type === 'text') vlog.log(`  [OPUS_INPUT text] ${block.text.slice(0, 200)}`);
      else if (block.type === 'tool_use')
        vlog.log(`  [OPUS_INPUT tool] ${block.name}(${JSON.stringify(block.input).slice(0, 200)})`);
    }
    logResponseBlocksHuman(vlog, 'Opus response', opusResponse.content, 4000);

    // Add Opus assistant response to the Opus conversation
    opusMessages.push({ role: 'assistant', content: opusResponse.content });

    // Find tool calls in Opus response
    const opusToolUses = opusResponse.content.filter(
      (block): block is Anthropic.Messages.ToolUseBlock => block.type === 'tool_use',
    );
    opusGeneration?.end({
      output: {
        contentBlocks: opusResponse.content,
        toolUseCount: opusToolUses.length,
        totalToolCallsUsed: totalToolCalls,
      },
      usage: {
        input: opusResponse.usage?.input_tokens || 0,
        output: opusResponse.usage?.output_tokens || 0,
      },
      model: OPUS_MODEL,
    });

    // If Opus made no tool calls, it's done (either gave up or reported evidence via text)
    if (opusToolUses.length === 0) {
      vlog.log(`[OPUS_INPUT] No tool calls — Opus finished`);
      vlog.human('No tool calls in this Opus step.');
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
        walletContext, // Forward wallet context so Opus-driven wallet tool calls work
      );
      vlog.human(`Executed tool: ${toolUse.name}`);
      vlog.human(`Tool input: ${formatToolInputHuman(toolUse.input as Record<string, unknown>)}`);
      vlog.human(`Tool result: ${clipText(result.text, 2000)}`);

      opusToolResults.push({ type: 'tool_result', tool_use_id: toolUse.id, content: result.text });

      // Update snapshot if tool triggered a refresh (stale-ref recovery, etc.)
      if (result.updatedSnapshot) {
        latestSnapshot = result.updatedSnapshot;
      }

      // ---- Drain abort check (Phase 8) ----
      // If the Opus-driven tool triggered a drain, break out of the tool for-loop.
      // The outer while(true) Opus loop is broken below.
      if (result.drainDetected) {
        vlog.log('[DRAIN] Opus input unlock aborted — drain detected');
        opusDrainDetected = true;
        opusDrainReport = result.drainReport;
        break; // Exit the for-loop over opusToolUses
      }
    }

    // If drain was detected during Opus tool execution, break the outer Opus conversation loop.
    if (opusDrainDetected) break;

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
      vlog.human(`Unlock success signal: ${signal}`);
      break;
    }

    // If we hit the tool budget, stop even if there are more steps
    if (totalToolCalls >= 3) {
      vlog.log(`[OPUS_INPUT] Tool budget exhausted (3/3) — stopping`);
      vlog.human('Opus input-unlock stopped: tool budget exhausted (3/3).');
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
    drainDetected: opusDrainDetected, // Phase 8: propagate drain detection to caller
    drainReport: opusDrainReport, // Phase 8: the drain report from the triggering tool
  };
}

// ============================================
// isEvidenceConclusive — Negative-only early exit
// ============================================
// Checks whether evidence is conclusively negative — the feature is clearly
// broken or missing — so we can skip remaining steps and go straight to the
// Judge. This saves expensive LLM calls + screenshots when the answer is clear.
//
// Positive exits (feature works) are intentionally NOT handled here. The LLM's
// stop_investigation tool is better suited for that — it sees full context,
// adapter directives, and required proof artifacts, so it won't prematurely
// terminate complex multi-step verifications (e.g., launchpad token launches).
//
// Returns false if evidence is ambiguous or insufficient (investigation continues).
function isEvidenceConclusive(evidence: EvidenceArtifact[], vlog: VLog): boolean {
  // --- Negative early exit: feature is clearly broken/missing ---
  // If we have no success evidence but medium+ negative signals (crash errors,
  // server 500s, dead buttons), the feature is broken or doesn't exist.
  // Only count medium/strong negatives — weak negatives (marketing text, vague
  // wording) are too speculative to warrant early termination.
  // Threshold of 2: two independent medium+ negative observations is conclusive
  // (e.g., "buttons disabled" + "JS confirms no game state").
  const strongNegativeCount = evidence.filter(
    (e) => (e.type === 'negative' || e.stage === 'negative') && (e.strength === 'medium' || e.strength === 'strong'),
  ).length;
  if (!computeActivationState(evidence).hasSuccessOrRealOutput && strongNegativeCount >= 2) {
    vlog.log(`[EARLY_EXIT] Negative: ${strongNegativeCount} medium+ negative items, no success evidence`);
    return true;
  }

  return false;
}

// ============================================
// pruneMessages — Keep the conversation context bounded
// ============================================
// Without pruning, the messages array grows ~2,500 tokens per step.
// By step 6, Sonnet sees 17,000+ input tokens → 30+ second responses.
// This function runs at the top of each step to cap context at ~10,000 tokens.
//
// Phase 2 (removal) runs first:
//   When messages exceed PRUNE_REMOVE_AFTER, find a safe exchange boundary
//   (a user message that isn't a tool_result), remove everything between
//   messages[0] and that boundary, and insert a step log summary.
//
// Phase 1 (shrinking) runs second on whatever remains:
//   For messages older than the last PRUNE_KEEP_RECENT:
//   - DOM YAML sections → "[omitted]" (saves ~800-1400 tokens each)
//   - Tool result strings > 200 chars → truncated to 150 chars
//   - Assistant text blocks > 200 chars → truncated to 200 chars
//   Tool_use blocks are never modified (required by Anthropic API).
function pruneMessages(messages: Anthropic.Messages.MessageParam[], stepLog: string[], vlog: VLog): void {
  // --- Phase 2 first: Remove very old exchanges ---
  // Runs before Phase 1 so we don't waste effort shrinking doomed messages.
  if (messages.length > PRUNE_REMOVE_AFTER) {
    // Find a safe boundary: the first user message in the "keep" region
    // that is NOT a tool_result. This ensures we don't orphan tool_result
    // blocks whose corresponding assistant tool_use was removed.
    const targetIndex = messages.length - PRUNE_KEEP_RECENT;
    let boundary = -1;

    for (let i = targetIndex; i < messages.length; i++) {
      const msg = messages[i];
      if (msg.role !== 'user') continue;

      // A tool_result message has array content with tool_result blocks
      const isToolResult =
        Array.isArray(msg.content) && (msg.content as Array<{ type: string }>).some((b) => b.type === 'tool_result');

      if (!isToolResult) {
        boundary = i;
        break;
      }
    }

    // Replace messages[1..boundary-1] with a single step log summary.
    // messages[0] is always kept (first step's page context).
    if (boundary > 1) {
      const summary =
        stepLog.length > 0 ? `[HISTORY] ${stepLog.join(' | ')}` : '[HISTORY] Earlier investigation steps omitted.';

      const removeCount = boundary - 1;
      messages.splice(1, removeCount, { role: 'assistant', content: summary });
      vlog.log(`[PRUNE] Phase 2: replaced ${removeCount} old messages with step log summary`);
    }
  }

  // --- Phase 1: Shrink old content in-place ---
  if (messages.length <= PRUNE_SHRINK_AFTER) return;

  const shrinkBoundary = messages.length - PRUNE_KEEP_RECENT;
  let shrunkCount = 0;

  // Start at index 1 — messages[0] (initial context) is always kept intact.
  for (let i = 1; i < shrinkBoundary; i++) {
    const msg = messages[i];

    // --- User messages with array content (screenshot + DOM, or tool results) ---
    if (msg.role === 'user' && Array.isArray(msg.content)) {
      const blocks = msg.content as Array<Record<string, any>>;

      for (const block of blocks) {
        // Replace DOM YAML with placeholder (saves ~800-1400 tokens per snapshot).
        // The DOM section runs from "DOM:\n" or "DOM (interactive only):\n" until
        // the next "\n\nEvidence state" or "\n\nNew evidence" delimiter, or end of string.
        // Must match both Tier 1 (full YAML) and Tier 2 (interactive-only) formats.
        if (
          block.type === 'text' &&
          typeof block.text === 'string' &&
          (block.text.includes('DOM:\n') || block.text.includes('DOM (interactive only):\n'))
        ) {
          const before = block.text.length;
          block.text = block.text.replace(
            /DOM(?: \(interactive only\))?:\n[\s\S]*?(?=\n\nEvidence state|\n\nNew evidence|$)/,
            'DOM: [omitted]',
          );
          if (block.text.length < before) shrunkCount++;
        }

        // Truncate long tool_result content strings
        if (block.type === 'tool_result' && typeof block.content === 'string' && block.content.length > 200) {
          block.content = block.content.slice(0, 150) + ' [...]';
          shrunkCount++;
        }
      }
    }

    // --- User messages with plain string content (non-visual steps, nudges) ---
    // Same dual-format match as above — handles both full YAML and interactive-only DOM.
    if (
      msg.role === 'user' &&
      typeof msg.content === 'string' &&
      (msg.content.includes('DOM:\n') || msg.content.includes('DOM (interactive only):\n'))
    ) {
      const before = msg.content.length;
      msg.content = msg.content.replace(
        /DOM(?: \(interactive only\))?:\n[\s\S]*?(?=\n\nEvidence state|\n\nNew evidence|$)/,
        'DOM: [omitted]',
      );
      if (msg.content.length < before) shrunkCount++;
    }

    // --- Assistant messages: truncate text, keep tool_use blocks intact ---
    if (msg.role === 'assistant' && Array.isArray(msg.content)) {
      const blocks = msg.content as Array<Record<string, any>>;

      for (const block of blocks) {
        if (block.type === 'text' && typeof block.text === 'string' && block.text.length > 200) {
          block.text = block.text.slice(0, 200) + ' [...]';
          shrunkCount++;
        }
        // tool_use blocks are NEVER modified — Anthropic API requires them intact
      }
    }
  }

  if (shrunkCount > 0) {
    vlog.log(`[PRUNE] Phase 1: shrunk ${shrunkCount} blocks in messages[1..${shrinkBoundary - 1}]`);
  }
}

export async function runInvestigatorLoop(
  page: Page,
  context: BrowserContext,
  claim: ExtractedClaim,
  strategy: string,
  evidence: EvidenceArtifact[],
  maxSteps: number,
  claimStartTime: number, // Claim timeout clock start (0 = not started yet)
  existingMessages: Anthropic.Messages.MessageParam[],
  vlog: VLog,
  scheduler: LLMScheduler, // Centralized LLM gateway — all API calls go through this
  claimTimeout: number = CLAIM_TIMEOUT, // Dynamic time budget — passed from orchestrator
  monitors?: PageMonitors, // Ambient console + network monitors (from orchestrator)
  options?: {
    allowOpusFallback?: boolean;
    adapterDirective?: string | null; // Hard protocol from adapter — appended to system prompt
    sharedDiscovery?: SharedDiscovery | null; // Cross-claim discovery bus for budget block sharing
    claimLabel?: string; // Human-readable label like "Claim 1: Mint domain" — used to filter own discoveries
  },
  walletContext?: WalletToolContext, // Wallet session + scanned token address (threaded to executeTool)
  tracer?: VerifyTracer | null, // Langfuse tracer — null when tracing is disabled
  claimSpan?: LangfuseSpanClient, // Langfuse claim-level span for nesting investigation spans
): Promise<{
  messages: Anthropic.Messages.MessageParam[];
  guidanceRequested: boolean;
  guidanceTried: string;
  guidanceStuckReason: string;
  stopReason: InvestigatorStopReason;
  stopDetail?: string;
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
  timedOut: boolean; // Whether the loop ended due to wall-clock timeout
  claimClockStartTime: number; // Effective claim timeout clock start after this loop
  drainReport?: DrainReport; // Set when drain was detected during this loop run
  stats: {
    httpRequestAttempts: number;
    uiExecutionAttempts: number;
    realtimeObservationMs: number;
    realtimeConnectionProbes: number;
  };
}> {
  const allowOpusFallback = options?.allowOpusFallback ?? true;

  // ---- Langfuse investigation span ----
  // Creates a span for this investigator run under the claim span.
  // Each step gets a child span with LLM generation and tool spans.
  const investigationSpan = tracer && claimSpan ? tracer.spanInvestigation(claimSpan) : undefined;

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
  // Cumulative wait time (ms) for the `wait` tool's per-claim budget cap.
  // Tracked here because executeTool is stateless per call.
  let cumulativeWaitMs = 0;
  const stats = {
    httpRequestAttempts: 0,
    uiExecutionAttempts: 0,
    realtimeObservationMs: 0,
    realtimeConnectionProbes: 0,
  };

  // --- Activation progress tracking ---
  // Tracks whether the Investigator is making progress toward ACTIVATING the feature
  // (not just navigating around). If it finds the capability but doesn't try to use it,
  // we auto-escalate to Opus or request_guidance after goalNoProgressCount >= 3.
  let goalNoProgressCount = 0;
  let lastActivationState: ActivationState = computeActivationState(evidence);

  // --- Wallet evidence tracking ---
  // Tracks how many entries are in window.__WALLET_EVIDENCE__ so we can detect
  // new transaction results between steps and surface them to the LLM.
  let lastWalletEvidenceCount = 0;

  // --- Drain detection state ---
  // Set when executeTool returns drainDetected: true.
  // Returned as part of the loop result so the orchestrator can read it per-claim.
  let drainReport: DrainReport | undefined;

  // --- Input unlock state ---
  // Tracks whether Input Unlock Mode was triggered on the current URL.
  // Prevents re-entry on the same page (guardrail: max once per URL).
  let inputUnlockUsedOnUrl = ''; // URL where input unlock was last attempted
  let consentUnlockUsedOnUrl = ''; // URL where consent checkbox fast-path was attempted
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
  // Once auth has been cleared (strong evidence shows successful bypass),
  // prevent re-detection from stale evidence text. Without this, old evidence
  // payloads containing "sign in to" re-trigger detectAuthGate() every step,
  // creating a ping-pong cycle that pushes spurious evidence artifacts.
  let authWasCleared = false;
  // Set when we exhaust the claim wall-clock budget.
  // The orchestrator uses this to skip expensive retry/escalation work.
  let timedOut = false;
  let stopReason: InvestigatorStopReason = 'step_budget_exhausted';
  let stopDetail: string | undefined;
  // Claim timeout clock starts lazily on first LLM dispatch.
  // This prevents queued/idle claim time from burning the budget.
  let claimClockStartTime = claimStartTime;

  // Effective elapsed/remaining wall-clock time for this claim.
  const getElapsedMs = (): number => (claimClockStartTime > 0 ? Date.now() - claimClockStartTime : 0);
  const getRemainingMs = (): number => Math.max(0, claimTimeout - getElapsedMs());

  // Start timeout clock at first actual model dispatch.
  const ensureClaimClockStarted = (): void => {
    if (claimClockStartTime <= 0) {
      claimClockStartTime = Date.now();
      vlog.log('Claim timeout clock started at first LLM dispatch');
    }
  };

  const endStepSpan = (
    stepSpan: LangfuseSpanClient | undefined,
    termination: string,
    detail?: string,
    actions: string = 'none',
    outcome: string = 'n/a',
  ): void => {
    stepSpan?.end({
      output: {
        termination,
        ...(detail ? { detail } : {}),
        actions,
        outcome,
      },
    });
  };

  // --- Step log for context pruning ---
  // Records a short summary of each step's actions + outcomes. Used by
  // pruneMessages() to build a history summary when old messages are removed.
  // Includes outcomes (URL changed, evidence found, no change) so the agent
  // knows what worked and what didn't even after old messages are pruned.
  const stepLog: string[] = [];

  // --- Lean context state ---
  // Tracks the current snapshot so we can detect content changes (SPA detection)
  // and provide the right DOM format on each step.
  //
  // Three-tier DOM strategy (saves ~2,000-3,000 tokens across a 6-step investigation):
  //   Tier 1: First visit to a URL → full annotated YAML (agent learns the page layout)
  //   Tier 2: Revisited URL with content change → interactive-only YAML (~60-70% smaller)
  //   Tier 3: Same URL, same content → compact JSON refs (cheapest)
  let currentSnapshot: SnapshotResult | null = null;
  let lastSnapshotUrl = ''; // URL when the last full snapshot was sent
  let lastSnapshotHash = ''; // Content hash for detecting SPA changes
  let lastEvidenceIndex = 0; // Index into evidence[] for delta tracking
  const visitedUrls = new Set<string>(); // URLs where a full YAML was already sent

  // Token address fetched by the LLM via fetch_token_address tool.
  // When set, the input gate fast path uses this instead of SAFE_DEFAULTS.
  // Cleared after use — one-shot per tool call.
  let fetchedTokenAddress: string | null = null;

  let needsScreenshot = messages.length === 0; // First message always gets a screenshot
  const claimTypes = classifyClaimTypes(claim);
  const executionPriorityDirective = buildExecutionPriorityDirective(claim);
  const executionFirstClaim = claimTypes.includes('wallet-transact') || TRANSACTIONAL_CLAIM_PATTERN.test(claim.claim);

  // Adapter directive: hard protocol block from the per-claim adapter (e.g. launchpad verification protocol).
  // Appended after all other system prompt sections so it has final authority.
  const adapterDirectiveBlock = options?.adapterDirective ? `\n\nADAPTER DIRECTIVE:\n${options.adapterDirective}` : '';

  // Build system message with strategy and pass condition
  const systemMessage = `\
${INVESTIGATOR_PROMPT}

STRATEGY FROM STRATEGIST:
${strategy}

CLAIM TO INVESTIGATE: ${claim.claim}
PASS CONDITION: ${claim.passCondition}
Your investigation succeeds ONLY when you observe this condition. Do NOT report real_output_observed or \
execution_succeeded until the pass condition is clearly met.
${executionPriorityDirective ? `\n\n${executionPriorityDirective}` : ''}${adapterDirectiveBlock}`;
  vlog.log(`[LLM_SYSTEM_PROMPT]\n${systemMessage}`);

  // Track whether the DOM snapshot hash changed this step — used by checkProgress()
  // to detect SPA interactions where the URL stays the same but content changes.
  let snapshotChangedThisStep = false;

  for (let step = 0; step < maxSteps + bonusGranted; step++) {
    // Reset per-step tracking
    snapshotChangedThisStep = false;

    // Check wall-clock timeout
    if (claimClockStartTime > 0 && getElapsedMs() > claimTimeout) {
      vlog.log('Wall-clock timeout reached for this claim');
      timedOut = true;
      stopReason = 'claim_timeout';
      stopDetail = 'Claim wall-clock timeout reached before starting next step.';
      MetricsRecorder.getInstance().incTimeout('claim');
      break;
    }

    // --- Negative early exit: feature clearly broken/missing ---
    // Minimum 3 steps ensures the LLM gets a fair chance to investigate
    // before we short-circuit to the Judge. Without this minimum, the
    // fast path (which auto-generates evidence via postActionProbe and
    // monitors in step 3) could trigger exit before the LLM even sees
    // the post-action page state.
    if (step >= 3 && isEvidenceConclusive(evidence, vlog)) {
      vlog.log(`[EARLY_EXIT] Negative evidence conclusive after ${step} steps — skipping to Judge`);
      stopReason = 'evidence_conclusive';
      stopDetail = `Conclusive evidence detected after ${step} completed steps.`;
      break;
    }

    stepsUsed = step + 1;
    const totalBudget = maxSteps + bonusGranted;
    // ---- Langfuse step span ----
    const stepSpan = tracer && investigationSpan ? tracer.spanStep(investigationSpan, stepsUsed) : undefined;
    let stepActionsForTrace = 'none';
    let stepOutcomeForTrace = 'n/a';
    vlog.log(`--- Investigator step ${stepsUsed}/${totalBudget} ---`);
    vlog.humanSection(`INVESTIGATOR STEP ${stepsUsed}/${totalBudget}`);
    vlog.human(`Current URL: ${page.url()}`);
    vlog.human(`Evidence artifacts so far: ${evidence.length}`);

    // --- Prune old conversation messages to keep context bounded ---
    // Runs every step but only activates once enough messages accumulate.
    // Phase 1 shrinks DOM/text in old messages; Phase 2 removes very old exchanges.
    pruneMessages(messages, stepLog, vlog);

    // --- Build evidence context (delta + state summary) ---
    // Instead of sending the full evidence list every step, we send:
    // 1. A one-line state summary (always present — deterministic, no LLM cost)
    // 2. Only new evidence since the last step (delta)
    const evidenceState = buildEvidenceStateSummary(evidence);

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
    const remainingMs = getRemainingMs();
    const remainingSeconds = Math.round(remainingMs / 1000);
    vlog.human(`Claim time remaining: ${remainingSeconds}s`);

    // If time is low (under 30s), append an urgency note to the step header.
    // This tells the investigator to report evidence immediately instead of
    // starting a new multi-step exploration that will get cut off by timeout.
    const timeNote =
      remainingSeconds <= 30
        ? ` | TIME LOW (${remainingSeconds}s left) — report evidence NOW, do not start new exploration`
        : ` | ${remainingSeconds}s remaining`;

    const activationForPrompt = computeActivationState(evidence);
    const injectExecutionReminder =
      executionFirstClaim && stepsUsed >= 2 && !activationForPrompt.hasAttempt && goalNoProgressCount >= 1;
    const executionReminder = injectExecutionReminder
      ? `\n[EXECUTION PRIORITY REMINDER]\n` +
        `You still have 0 execution_attempted evidence for a transactional claim. ` +
        `Next action must target the main transaction flow (connect_wallet then primary buy/swap/ticket CTA). ` +
        `Do not detour into FAQ/docs/how-it-works/chat unless proving a blocker. ` +
        `Exception: if the feature lives on an external platform (game server, Discord, Telegram, mobile app), ` +
        `use declare_untestable instead.`
      : '';

    // --- Check shared discovery bus for sibling budget blocks ---
    // If a sibling claim declared budget-limited, inject a hint so this claim
    // can immediately declare budget-limited too (if the same action is a prerequisite).
    // Returns empty string when the bus is empty — zero cost for most runs.
    const siblingDiscoveries = options?.sharedDiscovery
      ? options.sharedDiscovery.getForSibling(options.claimLabel ?? '')
      : [];
    const siblingDiscoveryText = formatSiblingDiscoveries(siblingDiscoveries);
    if (siblingDiscoveries.length > 0) {
      vlog.log(
        `[SHARED_DISCOVERY] Injecting ${siblingDiscoveries.length} sibling discovery(ies) into prompt: ` +
          siblingDiscoveries.map((d) => `"${d.action}" from ${d.fromClaim}`).join(', '),
      );
    }

    // --- Build the user message for this step ---
    if (needsScreenshot) {
      // Take a fresh screenshot and aria snapshot
      const [screenshot, snapshot] = await Promise.all([takeScreenshot(page), extractDOM(page)]);
      currentSnapshot = snapshot;

      // Detect whether this is a new page or content changed
      const currentUrl = page.url();
      const urlChanged = currentUrl !== lastSnapshotUrl;
      const contentChanged = snapshot.hash !== lastSnapshotHash;
      snapshotChangedThisStep = contentChanged;

      // Log snapshot info for debugging
      const snapshotChars = snapshot.full.length;
      const isTruncated = snapshot.full.includes('[... truncated');
      vlog.log(`\
Aria snapshot: ${snapshotChars} chars, ${snapshot.refs.size} interactive refs, \
hash=${snapshot.hash}${isTruncated ? ' (TRUNCATED)' : ''}`);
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

      // --- Three-tier DOM strategy ---
      // Tier 1: First visit to a URL → full annotated YAML (agent learns the page layout)
      // Tier 2: Revisited URL with content change → interactive-only YAML (~60-70% smaller)
      // Tier 3: Same URL, same content → compact JSON refs (cheapest)
      let userText: string;
      if (urlChanged || contentChanged) {
        if (visitedUrls.has(currentUrl)) {
          // Tier 2: Revisited URL — agent already saw the full layout for this URL.
          // Send interactive-only YAML (interactive + status + structural parents only).
          // Saves ~60-70% tokens compared to full snapshot on pages the agent already knows.
          userText = `\
Step ${stepsUsed}/${totalBudget}${timeNote}\nURL: ${currentUrl}\n\nDOM (interactive only):\n\
${snapshot.interactiveOnly}\n\n${evidenceState}`;
        } else {
          // Tier 1: First visit — full annotated YAML with [ref=@eN] markers.
          // Agent needs the complete DOM tree to understand page structure.
          visitedUrls.add(currentUrl);
          userText = `\
Step ${stepsUsed}/${totalBudget}${timeNote}\nURL: ${currentUrl}\n\nDOM:\n${snapshot.full}\n\n${evidenceState}`;
        }
        if (newEvidenceText) userText += `\n${newEvidenceText}`;
        if (executionReminder) userText += executionReminder;
        if (siblingDiscoveryText) userText += siblingDiscoveryText;
      } else {
        // Tier 3: Same page, same content → compact JSON refs (much cheaper)
        // The LLM already saw the DOM — just remind it of the interactive elements.
        userText = `\
Step ${stepsUsed}/${totalBudget}${timeNote}
URL: ${currentUrl}

Interactive elements:\n${JSON.stringify(snapshot.compactJSON)}

${evidenceState}`;
        if (newEvidenceText) userText += `\n${newEvidenceText}`;
        if (executionReminder) userText += executionReminder;
        if (siblingDiscoveryText) userText += siblingDiscoveryText;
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
      if (executionReminder) userText += executionReminder;
      if (siblingDiscoveryText) userText += siblingDiscoveryText;
      messages.push({ role: 'user', content: userText });
    }

    // Full prompt transcript for post-run debugging (DOM/ARIA, evidence state, and nudges).
    // We log only the latest message block because earlier history is already logged
    // when it was added in prior steps.
    const latestPromptMessage = messages[messages.length - 1];
    if (latestPromptMessage) {
      vlog.log(
        `[LLM_PROMPT] step=${stepsUsed} messages=${messages.length} ` +
          `snapshot_chars=${currentSnapshot?.full.length ?? 0} needsScreenshot=${needsScreenshot}`,
      );
      vlog.log(`[LLM_PROMPT_LAST_MESSAGE]\n${formatMessageForTranscript(latestPromptMessage)}`);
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
    // ---- Langfuse LLM generation (started before call, ended after response) ----
    const llmGen =
      stepSpan && tracer
        ? tracer.generation(stepSpan, `investigator-step-${stepsUsed}`, SONNET_MODEL, {
            input: {
              systemPrompt: systemMessage,
              messages,
              context: {
                step: stepsUsed,
                totalBudget,
                claim: claim.claim,
                passCondition: claim.passCondition,
                currentUrl: page.url(),
                remainingMs,
                needsScreenshot,
                evidenceCount: evidence.length,
                latestSnapshotHash: currentSnapshot?.hash ?? null,
              },
            },
            metadata: { stage: 'investigator-step' },
          })
        : undefined;
    try {
      ensureClaimClockStarted();
      // Queue-aware timeout: timeoutMs starts when the call is dispatched,
      // not while waiting in the scheduler queue.
      response = await scheduler.call({
        model: SONNET_MODEL,
        max_tokens: 1024,
        temperature: SONNET_INVESTIGATOR_TEMPERATURE,
        system: systemMessage,
        tools: TOOLS,
        messages,
        timeoutMs: adaptiveStepTimeout,
        label: `investigator-step-${stepsUsed}`,
      });
    } catch (err: any) {
      // --- Sonnet timeout → Opus retry (D) ---
      // If Sonnet timed out, retry this exact step with Opus.
      // Opus uses the same system prompt, tools, and conversation history.
      const sonnetTimedOut =
        err?.message === 'Sonnet timeout' ||
        (typeof err?.message === 'string' && err.message.includes('API timeout') && err.message.includes(SONNET_MODEL));
      if (sonnetTimedOut) {
        MetricsRecorder.getInstance().incTimeout('primary');
        // Short-circuit: check if enough claim time remains for an Opus call.
        // If not, skip Opus and proceed to Judge with current evidence.
        const claimRemainingMs = getRemainingMs();
        if (claimRemainingMs <= 0) {
          timedOut = true;
          vlog.log('[SONNET_TIMEOUT] skipping Opus fallback — claim timeout reached');
          stopReason = 'claim_timeout';
          stopDetail = 'Sonnet timed out and claim timeout was already reached.';
          llmGen?.end({ output: { error: 'Sonnet timeout; claim timeout reached before fallback.' } });
          endStepSpan(stepSpan, 'terminated', stopDetail, stepActionsForTrace, stepOutcomeForTrace);
          break; // Proceed to Judge with current evidence
        }
        if (claimRemainingMs < OPUS_FALLBACK_MIN_REMAINING_MS) {
          vlog.log(`\
[SONNET_TIMEOUT] skipping Opus fallback — only ${Math.round(claimRemainingMs / 1000)}s remaining \
(need ${Math.round(OPUS_FALLBACK_MIN_REMAINING_MS / 1000)}s)`);
          stopReason = 'sonnet_timeout_no_opus_time';
          stopDetail =
            `Sonnet timed out; only ${Math.round(claimRemainingMs / 1000)}s remained ` +
            `(< ${Math.round(OPUS_FALLBACK_MIN_REMAINING_MS / 1000)}s needed for Opus fallback).`;
          llmGen?.end({ output: { error: stopDetail } });
          endStepSpan(stepSpan, 'terminated', stopDetail, stepActionsForTrace, stepOutcomeForTrace);
          break; // Proceed to Judge with current evidence
        }

        if (!allowOpusFallback) {
          vlog.log('[SONNET_TIMEOUT] skipping Opus fallback — disabled by cost policy');
          stopReason = 'sonnet_timeout_opus_disabled';
          stopDetail = 'Sonnet timed out; Opus fallback disabled by cost policy.';
          llmGen?.end({ output: { error: stopDetail } });
          endStepSpan(stepSpan, 'terminated', stopDetail, stepActionsForTrace, stepOutcomeForTrace);
          break; // Soft cap policy
        }

        // Guardrail: skip expensive Opus fallback when no evidence exists yet.
        // In multi-claim runs this avoids high-cost retries that start from zero.
        if (evidence.length === 0) {
          vlog.log('[SONNET_TIMEOUT] skipping Opus fallback — no evidence gathered yet');
          stopReason = 'sonnet_timeout_no_evidence';
          stopDetail = 'Sonnet timed out; Opus fallback skipped because no evidence existed yet.';
          llmGen?.end({ output: { error: stopDetail } });
          endStepSpan(stepSpan, 'terminated', stopDetail, stepActionsForTrace, stepOutcomeForTrace);
          break; // Proceed to Judge with current evidence
        }

        vlog.log(`[SONNET_TIMEOUT] retrying with Opus (${Math.round(claimRemainingMs / 1000)}s remaining)`);
        try {
          // Queue-aware timeout: timeoutMs starts when the call is dispatched.
          response = await scheduler.call({
            model: OPUS_MODEL,
            max_tokens: 1024,
            temperature: OPUS_INVESTIGATOR_TEMPERATURE,
            system: systemMessage,
            tools: TOOLS,
            messages,
            timeoutMs: OPUS_TIMEOUT,
            label: `investigator-step-${stepsUsed}-opus-fallback`,
          });
          usedOpusFallback = true; // Route tokens to Opus counters below
          vlog.log(`[SONNET_TIMEOUT] Opus succeeded (${Date.now() - tApiStart}ms)`);
        } catch (opusErr: any) {
          vlog.log(`[SONNET_TIMEOUT] Opus also failed: ${opusErr.message}`);
          MetricsRecorder.getInstance().incTimeout('fallback');
          stopReason = 'sonnet_timeout_opus_failed';
          stopDetail = `Sonnet timed out, then Opus fallback failed: ${opusErr.message}`;
          llmGen?.end({ output: { error: stopDetail } });
          endStepSpan(stepSpan, 'terminated', stopDetail, stepActionsForTrace, stepOutcomeForTrace);
          break;
        }
      } else {
        vlog.log(`Sonnet call failed: ${err.message}`);
        stopReason = 'llm_error';
        stopDetail = `LLM call failed before tool execution: ${err.message}`;
        llmGen?.end({ output: { error: stopDetail } });
        endStepSpan(stepSpan, 'terminated', stopDetail, stepActionsForTrace, stepOutcomeForTrace);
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
    vlog.log(`\
LLM responded (${Date.now() - tApiStart}ms, \
${response.usage?.input_tokens || 0} in + ${response.usage?.output_tokens || 0} out)`);
    vlog.human(
      `LLM model: ${usedOpusFallback ? OPUS_MODEL : SONNET_MODEL} (${usedOpusFallback ? 'fallback' : 'primary'})`,
    );
    vlog.human(
      `LLM latency: ${Date.now() - tApiStart}ms ` +
        `(${response.usage?.input_tokens || 0} in + ${response.usage?.output_tokens || 0} out)`,
    );

    // Log response (full transcript + compact preview)
    vlog.log(`[LLM_RESPONSE_RAW] step=${stepsUsed} blocks=${response.content.length}`);
    for (const block of response.content) {
      if (block.type === 'text') {
        vlog.log(`[LLM_RESPONSE_TEXT]\n${block.text}`);
      } else if (block.type === 'tool_use') {
        vlog.log(`[LLM_RESPONSE_TOOL] ${block.name}\n${JSON.stringify(block.input)}`);
      } else {
        vlog.log(`[LLM_RESPONSE_BLOCK] ${block.type}`);
      }
    }

    // Keep compact preview lines for quick scanning in the transcript.
    for (const block of response.content) {
      if (block.type === 'text') vlog.log(`  [text] ${block.text.slice(0, 200)}`);
      else if (block.type === 'tool_use')
        vlog.log(`  [tool] ${block.name}(${JSON.stringify(block.input).slice(0, 200)})`);
    }
    logResponseBlocksHuman(vlog, 'Investigator response', response.content);

    // Add assistant response to conversation
    messages.push({ role: 'assistant', content: response.content });

    // Find tool calls
    const toolUses = response.content.filter(
      (block): block is Anthropic.Messages.ToolUseBlock => block.type === 'tool_use',
    );
    const modelUsed = usedOpusFallback ? OPUS_MODEL : SONNET_MODEL;

    if (toolUses.length === 0) {
      llmGen?.end({
        output: {
          contentBlocks: response.content,
          toolCallsPlanned: 0,
          termination: 'no_tool_calls',
        },
        usage: {
          input: response.usage?.input_tokens || 0,
          output: response.usage?.output_tokens || 0,
        },
        model: modelUsed,
      });
      vlog.log('No tool calls — nudging agent');
      vlog.human('No tool calls returned; nudging investigator to use tools.');
      messages.push({ role: 'user', content: 'Please use one of the available tools to continue your investigation.' });
      needsScreenshot = true;
      stepActionsForTrace = 'none';
      stepOutcomeForTrace = 'No tool calls returned by LLM';
      noProgressCount++;
      if (noProgressCount >= NO_PROGRESS_LIMIT) {
        vlog.log(`No progress for ${NO_PROGRESS_LIMIT} consecutive steps — stopping`);
        stopReason = 'no_progress';
        stopDetail = `No tool calls/no progress for ${NO_PROGRESS_LIMIT} consecutive steps.`;
        endStepSpan(stepSpan, 'terminated', stopDetail, stepActionsForTrace, stepOutcomeForTrace);
        break;
      }
      endStepSpan(
        stepSpan,
        'continue',
        'No tool calls returned; injected nudge message for next step.',
        stepActionsForTrace,
        stepOutcomeForTrace,
      );
      continue;
    }
    llmGen?.end({
      output: {
        contentBlocks: response.content,
        toolCallsPlanned: toolUses.length,
        termination: 'tool_calls_returned',
      },
      usage: {
        input: response.usage?.input_tokens || 0,
        output: response.usage?.output_tokens || 0,
      },
      model: modelUsed,
    });

    // Execute tool calls — pass the current refMap so click/typeText can resolve @eN refs
    const toolResults: Anthropic.Messages.ToolResultBlockParam[] = [];
    let anyVisualTool = false;
    const evidenceBeforeTools = evidence.length;
    let drainAborted = false; // Set when a drain is detected during tool execution
    let stopRequested = false; // Set when the agent calls stop_investigation
    let waitUsedThisStep = false; // Set when the agent calls the wait tool (exempt from no-progress)
    let nonVisualOnlyThisStep = true; // True if ALL tools this step are non-visual + succeeded
    let walletToolUsedThisStep = false; // Set when swap_tokens/get_wallet_balance/connect_wallet used
    let typeTextUsedThisStep = false; // Set when type_text is used (exempt from no-progress — input values don't change snapshot hash)

    for (const toolUse of toolUses) {
      vlog.human(`Planned tool: ${toolUse.name}`);
      vlog.human(`Tool input: ${formatToolInputHuman(toolUse.input as Record<string, unknown>)}`);
      if (toolUse.name === 'http_request') {
        stats.httpRequestAttempts++;
      }
      if (toolUse.name === 'run_javascript') {
        const code = ((toolUse.input as Record<string, unknown>).code as string) || '';
        if (/websocket|eventsource|sse|stream/i.test(code)) {
          stats.realtimeConnectionProbes++;
        }
      }

      // ---- Langfuse tool span ----
      const toolSpan =
        stepSpan && tracer
          ? tracer.spanTool(stepSpan, toolUse.name, toolUse.input as Record<string, unknown>)
          : undefined;
      // Total investigation steps so far — used by declare_untestable's premature-exit guard.
      // An agent that has already made 2+ HTTP requests or UI executions has done enough
      // work to legitimately conclude a claim is untestable.
      const totalSteps = stats.httpRequestAttempts + stats.uiExecutionAttempts;

      const result = await executeTool(
        page,
        context,
        toolUse.name,
        toolUse.input as Record<string, unknown>,
        evidence,
        currentSnapshot?.refs ?? new Map(),
        vlog,
        monitors,
        walletContext, // Thread wallet context for connect_wallet / get_wallet_balance
        cumulativeWaitMs, // Per-claim cumulative wait budget for the wait tool
        totalSteps, // For declare_untestable premature-exit guard
      );
      vlog.human(`Tool result: ${clipText(result.text, 2000)}`);

      // Update cumulative wait tracker if the wait tool was used.
      // The wait tool attaches _waitedMs to the result so we can track it here.
      const waitedMs = (result as { _waitedMs?: number })._waitedMs;
      if (waitedMs) {
        cumulativeWaitMs += waitedMs;
        waitUsedThisStep = true; // Exempt this step from no-progress detection
      }
      toolSpan?.end({ output: { text: result.text, guidanceRequested: result.guidanceRequested } });

      toolResults.push({ type: 'tool_result', tool_use_id: toolUse.id, content: result.text });

      if (!NON_VISUAL_TOOLS.has(toolUse.name)) anyVisualTool = true;

      // Track whether this step used only non-visual tools that succeeded.
      // If a visual tool was used or any tool errored, flip to false.
      if (!NON_VISUAL_TOOLS.has(toolUse.name) || !isSuccessfulToolResult(result.text)) {
        nonVisualOnlyThisStep = false;
      }

      // Track wallet tool usage — swap_tokens, get_wallet_balance, connect_wallet are
      // active investigation steps (acquiring tokens, checking balances, connecting wallet)
      // that don't produce execution_attempted evidence. Without this flag, the activation
      // stall detector falsely counts these steps as "stuck" and escalates to Opus.
      if (
        toolUse.name === 'swap_tokens' ||
        toolUse.name === 'get_wallet_balance' ||
        toolUse.name === 'connect_wallet'
      ) {
        walletToolUsedThisStep = true;
      }

      // Track type_text usage — typing into an input is a productive interaction
      // but doesn't change the aria snapshot hash (input values aren't reflected
      // in the accessibility tree). Without this, form-filling steps get counted
      // as "no progress" and the investigator is killed for doing the right thing.
      if (toolUse.name === 'type_text') {
        typeTextUsedThisStep = true;
      }

      // If any tool returned an updated snapshot (snapshot_interactive, or stale-ref
      // recovery in click/type_text), update our snapshot state so subsequent steps
      // use the fresh refs and content hash.
      if (result.updatedSnapshot) {
        // Track content change for progress detection — tool changed the page
        if (result.updatedSnapshot.hash !== lastSnapshotHash) {
          snapshotChangedThisStep = true;
        }
        currentSnapshot = result.updatedSnapshot;
        lastSnapshotHash = result.updatedSnapshot.hash;
        lastSnapshotUrl = page.url();
        vlog.log(`Snapshot refreshed via ${toolUse.name} (hash=${result.updatedSnapshot.hash})`);
      }

      // If the LLM called fetch_token_address, capture the first mint address
      // so the input gate fast path can use it instead of SAFE_DEFAULTS.
      // The result text format is: "1. <mint> — <name> ($<symbol>)"
      if (toolUse.name === 'fetch_token_address' && !result.text.startsWith('fetch_token_address failed')) {
        const mintMatch = result.text.match(/\d+\.\s+([1-9A-HJ-NP-Za-km-z]{32,44})\s+—/);
        if (mintMatch) {
          fetchedTokenAddress = mintMatch[1];
          vlog.log(`[FETCH_TOKEN] captured mint for fast path: ${fetchedTokenAddress.slice(0, 20)}...`);
        }
      }

      if (result.guidanceRequested) {
        guidanceRequested = true;
        guidanceTried = ((toolUse.input as Record<string, unknown>).tried as string) || '';
        guidanceStuckReason = ((toolUse.input as Record<string, unknown>).stuck_reason as string) || '';
      }

      // ---- Drain abort check (Phase 8) ----
      // If the tool triggered a drain, capture the report and break out of
      // the tool-use for-loop. The outer while step loop is broken below.
      if (result.drainDetected) {
        vlog.log('[DRAIN] Investigation aborted — unauthorized balance decrease detected');
        drainReport = result.drainReport;
        drainAborted = true;
        break; // Exit the for-loop over toolUses
      }

      // ---- Agent-requested stop ----
      // The LLM called stop_investigation — it has enough evidence and wants
      // to hand off to the Judge. Break the inner tool loop; the outer step
      // loop is broken below (same pattern as drainAborted).
      if (result.stopRequested) {
        stopRequested = true;
        break;
      }
    }

    // If drain was detected during tool execution, break the outer step loop immediately.
    // The drain report is already captured — no further investigation steps are needed.
    if (drainAborted) {
      stopReason = 'drain_detected';
      stopDetail = 'Drain detected during tool execution; investigation halted.';
      endStepSpan(stepSpan, 'terminated', stopDetail, stepActionsForTrace, stepOutcomeForTrace);
      break;
    }

    // If the agent called stop_investigation, break the outer step loop.
    // The agent has gathered enough evidence and wants to hand off to the Judge.
    if (stopRequested) {
      stopReason = 'agent_requested_stop';
      stopDetail = 'Agent called stop_investigation — sufficient evidence gathered.';
      vlog.log(`[STOP] Agent requested stop after ${stepsUsed} steps — skipping to Judge`);
      endStepSpan(stepSpan, 'terminated', stopDetail, stepActionsForTrace, stepOutcomeForTrace);
      break;
    }

    // Update deterministic execution counters from newly appended evidence.
    const newEvidenceForStep = evidence.slice(evidenceBeforeTools);
    const uiExecutionEvidenceCount = newEvidenceForStep.filter(
      (e) =>
        e.type === 'ui' &&
        (e.stage === 'execution_attempted' || e.stage === 'execution_succeeded' || e.stage === 'real_output_observed'),
    ).length;
    if (uiExecutionEvidenceCount > 0) {
      stats.uiExecutionAttempts += uiExecutionEvidenceCount;
    }
    const meaningfulEvidenceDelta = newEvidenceForStep.some((e) => e.strength === 'medium' || e.strength === 'strong');

    // Send tool results back
    messages.push({ role: 'user', content: toolResults });
    needsScreenshot = anyVisualTool;

    // --- Surface new wallet transaction results to the LLM ---
    // The mock Phantom wallet logs every sign/send/confirm to window.__WALLET_EVIDENCE__.
    // Without this, the agent is blind to transaction outcomes (e.g., "Mint Seed" fails
    // silently and the agent just sees "Processing..." then "0 nodes" with no clue why).
    if (walletContext?.session) {
      try {
        const walletFeedback: { type?: string; sent?: boolean; confirmed?: boolean; error?: string }[] =
          await page.evaluate(`
            (() => {
              try {
                var all = window.__WALLET_EVIDENCE__ || [];
                return all.slice(${lastWalletEvidenceCount}).map(function(e) {
                  return { type: e.type, sent: e.sent, confirmed: e.confirmed, error: e.error };
                });
              } catch(e) { return []; }
            })()
          `);

        if (walletFeedback.length > 0) {
          lastWalletEvidenceCount += walletFeedback.length;
          const lines = walletFeedback.map((e) => {
            if (e.error) return `[WALLET] ${e.type || 'transaction'} failed: ${e.error}`;
            if (e.confirmed) return `[WALLET] ${e.type || 'transaction'} confirmed on-chain`;
            if (e.sent) return `[WALLET] ${e.type || 'transaction'} sent but not confirmed`;
            return `[WALLET] ${e.type || 'signMessage'} signed`;
          });
          const summary = lines.join('\n');
          // Inject as a follow-up user message so the LLM sees the wallet feedback
          messages.push({ role: 'assistant', content: 'Noted.' });
          messages.push({ role: 'user', content: summary });
          vlog.log(summary);
        }
      } catch {
        // Page navigated or crashed — wallet evidence lost, skip silently
      }
    }

    // Track progress
    const currentUrl = page.url();
    const currentEvidenceCount = evidence.length;

    // --- Record step log entry (used by pruneMessages for history summaries) ---
    // Must include enough detail to prevent the LLM from redoing actions after
    // old messages are pruned. Each entry records:
    //   - The URL where the action was taken (stripped to path for brevity)
    //   - What was done: tool name + key argument (ref, text, URL, evidence stage)
    //   - What happened: URL change, evidence count change, or "no visible change"
    //
    // Example output:
    //   Step 1 [/]: click(@e3) → navigated to /swap
    //   Step 2 [/swap]: type_text(@e5,"ETH"), click(@e8) → 2 new evidence
    //   Step 3 [/swap]: report_evidence(execution_succeeded) → 1 new evidence
    const stepActions = toolUses
      .map((t) => {
        const input = t.input as Record<string, unknown>;
        // Include the most identifying argument for each tool type so the LLM
        // knows exactly what was done (not just "click" but "click(@e3)")
        if (t.name === 'click' && input.ref) return `click(${input.ref})`;
        if (t.name === 'type_text' && input.ref) {
          // Include first 20 chars of typed text — enough to recognize the value
          const text = String(input.text || '').slice(0, 20);
          return `type_text(${input.ref},"${text}")`;
        }
        if (t.name === 'navigate' && input.url) {
          // Strip domain from URL for brevity
          return `navigate(${String(input.url).replace(/https?:\/\/[^/]+/, '')})`;
        }
        if (t.name === 'report_evidence') return `report_evidence(${input.stage || ''})`;
        if (t.name === 'run_javascript') return 'run_javascript';
        if (t.name === 'http_request' && input.url) {
          return `http_request(${String(input.url)
            .replace(/https?:\/\/[^/]+/, '')
            .slice(0, 30)})`;
        }
        return t.name;
      })
      .join(', ');

    // Record the URL where this step's actions were taken (stripped to path)
    const stepUrl = lastUrl.replace(/https?:\/\/[^/]+/, '') || '/';

    let stepOutcome: string;
    if (currentUrl !== lastUrl) {
      // URL changed — record the destination path
      stepOutcome = `→ navigated to ${currentUrl.replace(/https?:\/\/[^/]+/, '')}`;
    } else if (currentEvidenceCount > lastEvidenceCount) {
      // Same URL but new evidence was gathered
      stepOutcome = `→ ${currentEvidenceCount - lastEvidenceCount} new evidence`;
    } else {
      // Nothing observable changed
      stepOutcome = '→ no visible change';
    }
    stepLog.push(`Step ${stepsUsed} [${stepUrl}]: ${stepActions} ${stepOutcome}`);
    vlog.human(`Step outcome: ${stepOutcome.replace(/^→\s*/, '')}`);
    vlog.human(`Step actions: ${stepActions || 'none'}`);
    stepActionsForTrace = stepActions || 'none';
    stepOutcomeForTrace = stepOutcome.replace(/^→\s*/, '');

    // Track consecutive steps on the same URL (used by input gate detection).
    // Reset when the URL changes — distinct from noProgressCount which tracks
    // lack of URL+evidence changes together.
    if (currentUrl === lastUrl) {
      samePageStepCount++;
    } else {
      samePageStepCount = 0;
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

    if (checkProgress(currentUrl, lastUrl, currentEvidenceCount, lastEvidenceCount, snapshotChangedThisStep)) {
      // Progress made — reset counter, grant bonus steps
      noProgressCount = 0;
      lastUrl = currentUrl;
      lastEvidenceCount = currentEvidenceCount;

      // Bonus steps are expensive: grant only on meaningful advancement.
      // URL churn alone and weak artifacts should not inflate the step budget.
      if (bonusGranted < MAX_BONUS && (meaningfulEvidenceDelta || goalProgress)) {
        bonusGranted = Math.min(bonusGranted + BONUS_BATCH, MAX_BONUS);
        vlog.log(`Progress detected — bonus steps granted (total budget now: ${maxSteps + bonusGranted})`);
      }
    } else if (waitUsedThisStep) {
      // The wait tool was used this step — the investigator intentionally paused to let
      // async content render. This is not "no progress" — it's a deliberate delay.
      // Don't increment noProgressCount so the agent isn't killed for waiting.
      vlog.log(`Wait used this step — exempting from no-progress detection`);
    } else if (typeTextUsedThisStep) {
      // type_text fills an input field — a productive form-filling interaction.
      // Input values don't change the aria snapshot hash, so checkProgress returns
      // false even though the investigator is actively working. Exempt these steps
      // so form-fill → click-submit sequences aren't killed mid-flow.
      vlog.log('type_text used this step — exempting from no-progress detection');
    } else if (nonVisualOnlyThisStep) {
      // The agent only used information-gathering tools (run_javascript, http_request,
      // read_page_text, etc.) and all succeeded. This IS investigation progress — the
      // agent is probing APIs, searching the DOM, checking JS bundles. Don't count it
      // as "no progress". The step budget + time budget already prevent infinite loops.
      vlog.log('Non-visual investigation tools only — exempting from no-progress detection');
    } else {
      noProgressCount++;
      if (noProgressCount >= NO_PROGRESS_LIMIT) {
        vlog.log(`No progress for ${NO_PROGRESS_LIMIT} consecutive steps — stopping`);
        stopReason = 'no_progress';
        stopDetail = `No measurable progress for ${NO_PROGRESS_LIMIT} consecutive steps.`;
        endStepSpan(stepSpan, 'terminated', stopDetail, stepActionsForTrace, stepOutcomeForTrace);
        break;
      }
    }

    if (goalProgress) {
      // Reset goal stall counter — we made activation progress
      goalNoProgressCount = 0;
      vlog.log(`\
Activation progress: capability=${currentActivation.hasCapability} attempt=${currentActivation.hasAttempt} \
success=${currentActivation.hasSuccessOrRealOutput}`);
    } else if (walletToolUsedThisStep) {
      // Wallet tools (swap_tokens, get_wallet_balance, connect_wallet) are active steps
      // toward verifying the claim — acquiring tokens, checking balances, connecting the
      // wallet to the dApp. They don't produce execution_attempted evidence (which is what
      // computeActivationState tracks), but they ARE progress toward activation. Without
      // this exemption, 3 wallet tool steps trigger a false activation stall → Opus escalation.
      vlog.log('Wallet tool used — exempting from activation stall detection');
    } else if (anyVisualTool && snapshotChangedThisStep) {
      // A visual tool (click, type_text, goto_url) was used AND the page content
      // changed as a result. This is real interaction progress — the investigator
      // is actively engaging with the feature (clicking buttons, expanding modals,
      // navigating tabs). The LLM may not have called report_evidence yet, but the
      // click itself IS progress toward activation. Without this exemption, the
      // stall detector kills investigations where the LLM interacts with visible
      // data but forgets to file report_evidence alongside each click.
      vlog.log('Visual tool with page change — exempting from activation stall detection');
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
    if (!authBlocked && !authWasCleared && !guidanceRequested) {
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
            payload: `\
Auth gate detected: "${authGate.trigger}". Auth type: ${authGate.authType}. \
Feature UI exists but requires authentication.`,
            strength: 'medium',
          });

          // Set noProgressCount high so the agent gets at most 1 more step
          // before stopping. Don't waste steps trying to log in.
          noProgressCount = NO_PROGRESS_LIMIT - 1;
          vlog.log(`[AUTH_GATE] early-stop triggered — noProgressCount set to ${noProgressCount}`);
        }
      }
    }

    // --- Auth gate CLEARANCE ---
    // If authBlocked was set earlier but the Investigator has since gathered
    // execution_succeeded or real_output_observed evidence, the auth wall was
    // bypassed (e.g. "Connect with Phantom" succeeded even though the page
    // text said "Sign in" → classified as email-oauth). Clear the flag so
    // consent/input gates re-enable and the preconditionEngine doesn't block
    // the Judge from being called.
    if (authBlocked && !guidanceRequested) {
      const hasStrongPostAuth = evidence.some(
        (e) =>
          e.type !== 'negative' &&
          e.strength === 'strong' &&
          (e.stage === 'execution_succeeded' || e.stage === 'real_output_observed'),
      );
      if (hasStrongPostAuth) {
        authBlocked = false;
        authWasCleared = true; // Prevent re-detection from stale evidence payloads
        noProgressCount = 0; // Reset — agent is making real progress past auth
        vlog.log('[AUTH_GATE] cleared — strong execution evidence found post-auth');
      }
    }

    // --- Consent gate detection + deterministic resolution ---
    // Handles modals where a terms checkbox must be toggled before a disabled
    // CTA (for example "I'm ready to play") becomes clickable.
    if (!guidanceRequested && !authBlocked && consentUnlockUsedOnUrl !== currentUrl) {
      const consentGate = await detectConsentGate(page, currentSnapshot, vlog);
      if (consentGate.detected) {
        consentUnlockUsedOnUrl = currentUrl;
        const preGateEvidenceCount = evidence.length;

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
          // no-op
        }

        const preToastCount = await capturePreUnlockState(page);
        const preUrl = page.url();
        let fastPathDrainDetected = false;

        let usedDomFallback = consentGate.requiresDomFallback;
        let domFallbackClickedCta = false;
        let domFallbackFoundCheckbox = false;
        let domFallbackToggleStrategy: string | null = null;
        let domFallbackCtaDisabledAfterToggle: boolean | null = null;

        if (consentGate.checkboxRef && !usedDomFallback) {
          vlog.log(
            `[CONSENT_GATE] deterministic action: click checkbox ${consentGate.checkboxRef} ` +
              `("${consentGate.checkboxLabel}")`,
          );
          const checkboxResult = await executeTool(
            page,
            context,
            'click',
            { ref: consentGate.checkboxRef },
            evidence,
            currentSnapshot?.refs ?? new Map(),
            vlog,
            monitors,
            walletContext,
          );

          if (checkboxResult.updatedSnapshot) {
            currentSnapshot = checkboxResult.updatedSnapshot;
            lastSnapshotHash = checkboxResult.updatedSnapshot.hash;
            lastSnapshotUrl = page.url();
          }

          if (checkboxResult.drainDetected) {
            vlog.log('[DRAIN] Consent gate fast path aborted — drain detected after checkbox click');
            drainReport = checkboxResult.drainReport;
            fastPathDrainDetected = true;
          }

          const checkboxClickFailed =
            checkboxResult.text.startsWith('Could not find') || checkboxResult.text.startsWith('Error:');
          if (checkboxClickFailed) {
            usedDomFallback = true;
            vlog.log('[CONSENT_GATE] checkbox ref click failed — switching to DOM fallback');
          }
        }

        if (!fastPathDrainDetected && usedDomFallback) {
          const code = buildConsentGateFallbackCode(consentGate.ctaLabel);
          vlog.log('[CONSENT_GATE] deterministic action: run_javascript DOM fallback (toggle + CTA)');
          const domFallbackResult = await executeTool(
            page,
            context,
            'run_javascript',
            {
              code,
              write_reason: 'Toggle consent checkbox and click readiness CTA in a blocking modal',
            },
            evidence,
            currentSnapshot?.refs ?? new Map(),
            vlog,
            monitors,
            walletContext,
          );

          if (domFallbackResult.drainDetected) {
            vlog.log('[DRAIN] Consent gate fast path aborted — drain detected during DOM fallback');
            drainReport = domFallbackResult.drainReport;
            fastPathDrainDetected = true;
          }

          if (!fastPathDrainDetected) {
            let needsPlaywrightClick = false;
            try {
              const parsed = JSON.parse(domFallbackResult.text) as {
                foundCheckbox?: boolean;
                clickedCta?: boolean;
                customToggleStrategy?: string | null;
                ctaDisabledAfterToggle?: boolean | null;
                needsPlaywrightClick?: boolean;
              };
              domFallbackFoundCheckbox = !!parsed.foundCheckbox;
              domFallbackClickedCta = !!parsed.clickedCta;
              domFallbackToggleStrategy = parsed.customToggleStrategy ?? null;
              domFallbackCtaDisabledAfterToggle =
                typeof parsed.ctaDisabledAfterToggle === 'boolean' ? parsed.ctaDisabledAfterToggle : null;
              needsPlaywrightClick = !!parsed.needsPlaywrightClick;
              vlog.log(
                `[CONSENT_GATE] DOM fallback result: toggleStrategy=${domFallbackToggleStrategy ?? 'none'} ` +
                  `ctaDisabledAfterToggle=${domFallbackCtaDisabledAfterToggle ?? 'unknown'} ` +
                  `clickedCta=${domFallbackClickedCta}`,
              );
            } catch {
              // Best-effort parse only — fallback still may have worked.
            }

            // Playwright click fallback for React controlled checkboxes.
            // The JS eval tagged the checkbox with a data attribute when the CTA stayed
            // disabled after toggling. Playwright's native click generates trusted pointer
            // events that React's event delegation captures.
            if (needsPlaywrightClick && !domFallbackClickedCta) {
              try {
                const checkboxLocator = page.locator('[data-consent-gate-checkbox="1"]');
                // Uncheck first if prototype setter already set checked=true — React's state
                // still holds false, so click from checked→unchecked then unchecked→checked
                // gives React a clean toggle cycle.
                const isAlreadyChecked = await checkboxLocator.isChecked({ timeout: 2000 }).catch(() => false);
                if (isAlreadyChecked) {
                  await checkboxLocator.click({ timeout: 2000 });
                  await page.waitForTimeout(200);
                }
                await checkboxLocator.click({ timeout: 2000 });

                // Wait for React to re-render and enable the CTA before the next step
                // clicks it. Without this, the CTA click races React's state update.
                // Uses a string expression because this runs in the browser context,
                // and the backend tsconfig doesn't include DOM types.
                if (consentGate.ctaLabel) {
                  const escapedLabel = consentGate.ctaLabel.replace(/'/g, "\\'");
                  await page
                    .waitForFunction(
                      `(() => {
                        const label = '${escapedLabel}'.toLowerCase();
                        const buttons = Array.from(document.querySelectorAll('button'));
                        const cta = buttons.find(b => (b.textContent || '').toLowerCase().includes(label));
                        return cta && !cta.disabled;
                      })()`,
                      { timeout: 1500 },
                    )
                    .catch(() => {});
                } else {
                  await page.waitForTimeout(500);
                }

                vlog.log('[CONSENT_GATE] Playwright checkbox click succeeded');
                await page.evaluate(
                  `document.querySelector('[data-consent-gate-checkbox]')` +
                    `?.removeAttribute('data-consent-gate-checkbox')`,
                );
              } catch {
                vlog.log('[CONSENT_GATE] Playwright checkbox click failed');
                await page
                  .evaluate(
                    `document.querySelector('[data-consent-gate-checkbox]')` +
                      `?.removeAttribute('data-consent-gate-checkbox')`,
                  )
                  .catch(() => {});
              }
            }

            try {
              const refreshed = await extractDOM(page);
              currentSnapshot = refreshed;
              lastSnapshotHash = refreshed.hash;
              lastSnapshotUrl = page.url();
            } catch {
              // no-op
            }
          }
        }

        if (!fastPathDrainDetected && !domFallbackClickedCta && (consentGate.ctaRef || consentGate.ctaLabel)) {
          const ctaInput = consentGate.ctaRef
            ? { ref: consentGate.ctaRef, text: consentGate.ctaLabel }
            : { text: consentGate.ctaLabel };
          vlog.log(
            `[CONSENT_GATE] deterministic action: click CTA ${consentGate.ctaRef ?? '(text fallback)'} ` +
              `("${consentGate.ctaLabel}")`,
          );
          const ctaResult = await executeTool(
            page,
            context,
            'click',
            ctaInput,
            evidence,
            currentSnapshot?.refs ?? new Map(),
            vlog,
            monitors,
            walletContext,
          );

          if (ctaResult.updatedSnapshot) {
            currentSnapshot = ctaResult.updatedSnapshot;
            lastSnapshotHash = ctaResult.updatedSnapshot.hash;
            lastSnapshotUrl = page.url();
          }

          if (ctaResult.drainDetected) {
            vlog.log('[DRAIN] Consent gate fast path aborted — drain detected after CTA click');
            drainReport = ctaResult.drainReport;
            fastPathDrainDetected = true;
          }
        }

        if (fastPathDrainDetected) {
          stopReason = 'drain_detected';
          stopDetail = 'Drain detected during deterministic consent-gate fast path.';
          stepActionsForTrace = 'consent_gate_fast_path';
          stepOutcomeForTrace = 'terminated due to drain detection';
          endStepSpan(stepSpan, 'terminated', stopDetail, stepActionsForTrace, stepOutcomeForTrace);
          break;
        }

        let unlocked = await verifyConsentGateUnlock(page, consentGate.ctaLabel, preUrl, vlog);
        if (!unlocked) {
          unlocked = await verifyUnlock(page, preDisabledCount, preUrl, preToastCount, vlog);
        }
        if (unlocked) {
          const postActivation = computeActivationState(evidence);
          lastActivationState = postActivation;
          goalNoProgressCount = 0;
          vlog.log('[CONSENT_GATE] deterministic unlock succeeded');
          vlog.human('Deterministic consent unlock succeeded.');
        } else {
          vlog.log('[CONSENT_GATE] unlock not confirmed after deterministic actions');
          vlog.human('Deterministic consent unlock attempted; unlock not confirmed.');
        }

        const consentEvidence = evidence.slice(preGateEvidenceCount);
        const evidenceSummary =
          consentEvidence.length > 0
            ? consentEvidence.map((e) => `- [${e.stage}] ${e.claim_fragment}: ${e.payload.slice(0, 120)}`).join('\n')
            : '- No output evidence captured yet';
        const termsAnchorRef =
          currentSnapshot?.compactJSON.find(
            (el) =>
              (el.role === 'link' || el.role === 'button') &&
              /terms|conditions|agree|over\s*18|years?\s*old/i.test(el.name || ''),
          )?.ref ?? null;
        const nextStepInstruction = unlocked
          ? 'Continue from the current page state and verify the claim outcome.'
          : `Gate still appears locked. Immediate next step: ` +
            `use screenshot + ARIA refs to click the consent toggle near ` +
            `the terms/over-18 text (do NOT click the terms link), ` +
            `confirm "${consentGate.ctaLabel || 'the CTA'}" is enabled, ` +
            `then click it once. Use run_javascript only if direct click attempts fail.`;

        const consentMessage = [
          '[DETERMINISTIC CONSENT ACTIONS COMPLETED — do not repeat]',
          usedDomFallback
            ? `1. Used DOM fallback to toggle consent control` +
              `${domFallbackFoundCheckbox ? '' : ' (checkbox target uncertain)'}` +
              `${domFallbackToggleStrategy ? ` [strategy=${domFallbackToggleStrategy}]` : ''}`
            : `1. Clicked consent checkbox "${consentGate.checkboxLabel}" (${consentGate.checkboxRef})`,
          consentGate.ctaRef || consentGate.ctaLabel
            ? `2. Clicked CTA "${consentGate.ctaLabel}" (${consentGate.ctaRef ?? 'text match'})`
            : '2. No CTA match found in deterministic pass',
          unlocked ? '3. Result: consent gate unlocked' : '3. Result: unlock not yet confirmed',
          `Known terms anchor ref: ${termsAnchorRef ?? 'none'}`,
          '',
          'Evidence captured during these actions:',
          evidenceSummary,
          '',
          nextStepInstruction,
        ].join('\n');

        messages.push({ role: 'user', content: consentMessage });
        needsScreenshot = true;
        lastSnapshotHash = '';
        stepActionsForTrace = 'consent_gate_fast_path';
        stepOutcomeForTrace = unlocked ? 'consent gate unlocked' : 'consent gate unlock not confirmed';
        endStepSpan(
          stepSpan,
          'continue',
          'Deterministic consent-gate actions completed; injected context and continuing.',
          stepActionsForTrace,
          stepOutcomeForTrace,
        );
        continue;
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

        // --- Resolution: prefer LLM-fetched token, then deterministic resolveValue ---
        // If the LLM called fetch_token_address this step and we're looking for a
        // solana_address, use the fetched token directly. Otherwise fall back to
        // resolveValue() which tries on-page extraction → SAFE_DEFAULTS.
        let resolution: InputGateResolution | null = null;

        if (fetchedTokenAddress && gate.classifiedType === 'solana_address') {
          // LLM reasoned about context and fetched a specific token — use it
          vlog.log(`[INPUT_GATE] using LLM-fetched token: ${fetchedTokenAddress.slice(0, 20)}...`);
          resolution = {
            value: fetchedTokenAddress,
            source: 'onpage' as const, // Treat as "found a value" (not a blind default)
            submitRef: gate.submitRef,
            submitLabel: gate.submitLabel,
            ctaRef: gate.disabledCtaRefs[0] ?? null,
            ctaLabel: gate.disabledCtaLabels[0] ?? '',
          };
          fetchedTokenAddress = null; // One-shot — don't reuse stale tokens
        } else {
          // No fetched token (or wrong input type) — use deterministic resolution
          resolution = await resolveValue(page, gate, vlog);
        }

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
          vlog.log(`\
[FAST_PATH] deterministic action: type_text ${gate.textboxRef} value="${resolution.value.slice(0, 40)}..."`);
          const typeResult = await executeTool(
            page,
            context,
            'type_text',
            { ref: gate.textboxRef, text: resolution.value },
            evidence,
            currentSnapshot?.refs ?? new Map(),
            vlog,
            monitors,
            walletContext,
          );

          // ---- Drain check after type_text (Phase 8) ----
          // type_text is in TRANSACTION_TOOLS because it may trigger wallet interactions.
          let fastPathDrainDetected = false;
          if (typeResult.drainDetected) {
            vlog.log('[DRAIN] Fast path aborted — drain detected after type_text');
            drainReport = typeResult.drainReport;
            fastPathDrainDetected = true;
          }

          // If type succeeded, click buttons in order: submit first (if present), then CTA.
          // Many input-gated UIs have a two-step flow: Type value → Click "Set Token" →
          // Disabled CTAs (Copy URL, Generate, etc.) become enabled.
          const typeSucceeded = !typeResult.text.startsWith('Error:') && !typeResult.text.startsWith('Could not find');

          if (typeSucceeded && resolution.submitRef && !fastPathDrainDetected) {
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
              walletContext,
            );

            // Update snapshot after submit click
            if (submitResult.updatedSnapshot) {
              currentSnapshot = submitResult.updatedSnapshot;
              lastSnapshotHash = submitResult.updatedSnapshot.hash;
              lastSnapshotUrl = page.url();
            }

            // ---- Drain check after submit click (Phase 8) ----
            if (submitResult.drainDetected) {
              vlog.log('[DRAIN] Fast path aborted — drain detected after submit click');
              drainReport = submitResult.drainReport;
              fastPathDrainDetected = true;
            }

            // Small delay to let the UI react to the submit (enable CTAs, update URL, etc.)
            if (!fastPathDrainDetected) await page.waitForTimeout(500);
          }

          if (typeSucceeded && resolution.ctaRef && !fastPathDrainDetected) {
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
              walletContext,
            );

            // Update snapshot if click returned one (stale-ref recovery)
            if (clickResult.updatedSnapshot) {
              currentSnapshot = clickResult.updatedSnapshot;
              lastSnapshotHash = clickResult.updatedSnapshot.hash;
              lastSnapshotUrl = page.url();
            }

            // ---- Drain check after CTA click (Phase 8) ----
            if (clickResult.drainDetected) {
              vlog.log('[DRAIN] Fast path aborted — drain detected after CTA click');
              drainReport = clickResult.drainReport;
              fastPathDrainDetected = true;
            }
          }

          // If drain was detected during any fast path step, break out to the main loop.
          if (fastPathDrainDetected) {
            stopReason = 'drain_detected';
            stopDetail = 'Drain detected during deterministic input-gate fast path.';
            endStepSpan(stepSpan, 'terminated', stopDetail, stepActionsForTrace, stepOutcomeForTrace);
            break;
          }

          // Verify the unlock succeeded (disabled buttons dropped, URL changed, or NEW toast)
          const unlocked = await verifyUnlock(page, preDisabledCount, preUrl, preToastCount, vlog);

          if (unlocked) {
            // Success — update activation state and continue with Sonnet
            const postActivation = computeActivationState(evidence);
            lastActivationState = postActivation;
            goalNoProgressCount = 0;
            vlog.log(`[INPUT_GATE] deterministic unlock succeeded (source=${resolution.source})`);
            vlog.human(`Deterministic input unlock succeeded (source=${resolution.source}).`);
          } else if (resolution.source !== 'llm') {
            // Deterministic resolution didn't work — fall back to Opus
            vlog.log(`[INPUT_GATE] deterministic unlock failed — falling back to Opus`);
            const unlockResult = await callOpusInputUnlock(
              page,
              context,
              claim,
              evidence,
              gate,
              vlog,
              scheduler,
              monitors,
              walletContext, // Forward wallet context so Opus-driven wallet tool calls work
              tracer,
              stepSpan,
              stepsUsed,
            );

            // Track Opus tokens
            opusUnlockInputTokens += unlockResult.inputTokens;
            opusUnlockOutputTokens += unlockResult.outputTokens;
            opusUnlockCalls += unlockResult.llmCalls;

            // Update snapshot from Opus actions
            currentSnapshot = unlockResult.updatedSnapshot;
            lastSnapshotHash = unlockResult.updatedSnapshot.hash;
            lastSnapshotUrl = page.url();

            // ---- Drain abort check (Phase 8) ----
            // If Opus tool calls triggered a drain, capture the report and break.
            if (unlockResult.drainDetected) {
              vlog.log('[DRAIN] Opus unlock returned drain signal — aborting main loop');
              drainReport = unlockResult.drainReport;
              stopReason = 'drain_detected';
              stopDetail = 'Drain detected during Opus input-unlock flow.';
              endStepSpan(stepSpan, 'terminated', stopDetail, stepActionsForTrace, stepOutcomeForTrace);
              break; // Exit the input gate section — the outer while step loop breaks below
            }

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
              vlog.human(`Opus unlock path succeeded; injected ${opusEvidence.length} evidence items into context.`);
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
          vlog.human(`Deterministic fast-path injected ${fastPathEvidence.length} evidence items into context.`);

          // Take fresh snapshot so Sonnet sees the post-unlock state
          needsScreenshot = true;
          lastSnapshotHash = ''; // Force full DOM on next step
          endStepSpan(
            stepSpan,
            'continue',
            'Deterministic/Opus input-gate actions completed; injected context and continuing.',
            stepActionsForTrace,
            stepOutcomeForTrace,
          );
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
      vlog.human('Activation stalled: capability found but no execution attempt after 3 steps.');
      guidanceRequested = true;
      guidanceTried = `\
Found feature UI/capability but unable to activate — tried navigating and inspecting but no execution attempted`;
      guidanceStuckReason =
        'Feature page found but cannot determine how to trigger/test the feature with available inputs';
      stopReason = 'activation_stall_guidance';
      stopDetail = 'Activation stalled: capability found but no execution attempt after 3 steps.';
      endStepSpan(stepSpan, 'terminated', stopDetail, stepActionsForTrace, stepOutcomeForTrace);
      break;
    }

    // If guidance was requested, break out to let the orchestrator handle it
    if (guidanceRequested) {
      vlog.log('Guidance requested — breaking to escalate to Opus');
      vlog.human('Guidance requested; investigator loop stopping for escalation.');
      stopReason = 'guidance_requested';
      stopDetail = 'Guidance was requested by the investigator.';
      endStepSpan(stepSpan, 'terminated', stopDetail, stepActionsForTrace, stepOutcomeForTrace);
      break;
    }

    endStepSpan(stepSpan, 'completed', undefined, stepActionsForTrace, stepOutcomeForTrace);
  }

  // ---- End Langfuse investigation span ----
  investigationSpan?.end({
    output: {
      stepsUsed,
      evidenceCount: evidence.length,
      timedOut,
      guidanceRequested,
      stopReason,
      ...(stopDetail ? { stopDetail } : {}),
      noProgressCount,
      goalNoProgressCount,
      sonnetLlmCalls,
      opusUnlockCalls,
      opusFallbackCalls,
      claimRemainingMs: getRemainingMs(),
    },
  });

  return {
    messages,
    guidanceRequested,
    guidanceTried,
    guidanceStuckReason,
    stopReason,
    stopDetail,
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
    timedOut,
    claimClockStartTime,
    drainReport, // Propagate drain report to orchestrator (set when drain was detected)
    stats,
  };
}
