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
import Anthropic from "@anthropic-ai/sdk";

// Playwright types
import { Page, BrowserContext } from "playwright";

// Config constants
import {
  anthropic,
  SONNET_MODEL,
  STEP_TIMEOUT,
  CLAIM_TIMEOUT,
  NO_PROGRESS_LIMIT,
  MAX_BONUS,
  BONUS_BATCH,
} from "./config";

// Internal types — includes activation state helpers for tracking goal progress
import { EvidenceArtifact, VerifyClaim, SnapshotResult, ActivationState, computeActivationState } from "./types";

// Logger
import { VerifyLogger } from "./logger";

// Investigator prompt
import { INVESTIGATOR_PROMPT } from "./agents";

// Tool registry and executor
import { TOOLS } from "./tools/registry";
import { executeTool } from "./tools/executeTool";

// Utils
import { takeScreenshot } from "./utils/screenshot";
import { extractDOM } from "./utils/domSummary";
import { NON_VISUAL_TOOLS, checkProgress } from "./utils/progress";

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
): Promise<{
  messages: Anthropic.Messages.MessageParam[];
  guidanceRequested: boolean;
  guidanceTried: string;
  guidanceStuckReason: string;
  stepsUsed: number;
  inputTokens: number;
  outputTokens: number;
  llmCalls: number;
}> {
  // Conversation history — continues from any existing messages
  const messages: Anthropic.Messages.MessageParam[] = [...existingMessages];

  // Token tracking
  let inputTokens = 0;
  let outputTokens = 0;
  let llmCalls = 0;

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

  // Guidance request state
  let guidanceRequested = false;
  let guidanceTried = "";
  let guidanceStuckReason = "";

  // --- Lean context state ---
  // Tracks the current snapshot so we can detect content changes (SPA detection)
  // and provide compact refs on repeat visits instead of the full YAML tree.
  let currentSnapshot: SnapshotResult | null = null;
  let lastSnapshotUrl = ""; // URL when the last full snapshot was sent
  let lastSnapshotHash = ""; // Content hash for detecting SPA changes
  let lastEvidenceIndex = 0; // Index into evidence[] for delta tracking

  let needsScreenshot = messages.length === 0; // First message always gets a screenshot

  // Build system message with strategy
  const systemMessage = `${INVESTIGATOR_PROMPT}\n\nSTRATEGY FROM STRATEGIST:\n${strategy}\n\nCLAIM TO INVESTIGATE: ${claim.claim}\nVERIFICATION HINT: ${claim.verify}`;

  for (let step = 0; step < maxSteps + bonusGranted; step++) {
    // Check wall-clock timeout
    if (Date.now() - claimStartTime > CLAIM_TIMEOUT) {
      vlog.log("Wall-clock timeout reached for this claim");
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
          evidence.map((e) => `${e.claim_fragment}=${e.strength}`).join(", ")
        : "Evidence state: none yet";

    // New evidence since last step
    const newEvidence = evidence.slice(lastEvidenceIndex);
    const newEvidenceText =
      newEvidence.length > 0
        ? "New evidence:\n" +
          newEvidence
            .map(
              (e, i) =>
                `[${lastEvidenceIndex + i}] ${e.type}/${e.strength}: ${e.claim_fragment} — ${e.payload.slice(0, 80)}`,
            )
            .join("\n")
        : "";
    // Update the delta tracker for next step
    lastEvidenceIndex = evidence.length;

    // --- Compute remaining wall-clock time for this claim ---
    // The investigator needs to know how much time is left so it can
    // prioritize quick actions (activate the feature NOW) over slow ones
    // (navigate to a different page to find input data).
    const elapsedMs = Date.now() - claimStartTime;
    const remainingMs = Math.max(0, CLAIM_TIMEOUT - elapsedMs);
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
      const isTruncated = snapshot.full.includes("[... truncated");
      vlog.log(
        `Aria snapshot: ${snapshotChars} chars, ${snapshot.refs.size} interactive refs, hash=${snapshot.hash}${isTruncated ? " (TRUNCATED)" : ""}`,
      );
      vlog.log(`URL changed: ${urlChanged}, content changed: ${contentChanged}`);

      // Update tracking for next comparison
      lastSnapshotUrl = currentUrl;
      lastSnapshotHash = snapshot.hash;

      // Strip old screenshots to keep context lean
      for (const msg of messages) {
        if (msg.role === "user" && Array.isArray(msg.content)) {
          msg.content = msg.content.map((block) =>
            block.type === "image" ? { type: "text" as const, text: "[previous screenshot]" } : block,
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
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: screenshot } },
          { type: "text", text: userText },
        ],
      });
    } else {
      // Non-visual tool was used — no DOM, no screenshot needed
      let userText = `Step ${stepsUsed}/${totalBudget}${timeNote} (page unchanged)\n\n${evidenceState}`;
      if (newEvidenceText) userText += `\n${newEvidenceText}`;
      messages.push({ role: "user", content: userText });
    }

    // Call Sonnet
    const tApiStart = Date.now();
    let response: Anthropic.Messages.Message;
    try {
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Sonnet timeout")), STEP_TIMEOUT),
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
      vlog.log(`Sonnet call failed: ${err.message}`);
      break;
    }

    llmCalls++;
    inputTokens += response.usage?.input_tokens || 0;
    outputTokens += response.usage?.output_tokens || 0;
    vlog.log(
      `Sonnet responded (${Date.now() - tApiStart}ms, ${response.usage?.input_tokens || 0} in + ${response.usage?.output_tokens || 0} out)`,
    );

    // Log response
    for (const block of response.content) {
      if (block.type === "text") vlog.log(`  [text] ${block.text.slice(0, 200)}`);
      else if (block.type === "tool_use")
        vlog.log(`  [tool] ${block.name}(${JSON.stringify(block.input).slice(0, 200)})`);
    }

    // Add assistant response to conversation
    messages.push({ role: "assistant", content: response.content });

    // Find tool calls
    const toolUses = response.content.filter(
      (block): block is Anthropic.Messages.ToolUseBlock => block.type === "tool_use",
    );

    if (toolUses.length === 0) {
      vlog.log("No tool calls — nudging agent");
      messages.push({ role: "user", content: "Please use one of the available tools to continue your investigation." });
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

    for (const toolUse of toolUses) {
      const result = await executeTool(
        page,
        context,
        toolUse.name,
        toolUse.input as Record<string, unknown>,
        evidence,
        currentSnapshot?.refs ?? new Map(),
        vlog,
      );

      toolResults.push({ type: "tool_result", tool_use_id: toolUse.id, content: result.text });

      if (!NON_VISUAL_TOOLS.has(toolUse.name)) anyVisualTool = true;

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
        guidanceTried = ((toolUse.input as Record<string, unknown>).tried as string) || "";
        guidanceStuckReason = ((toolUse.input as Record<string, unknown>).stuck_reason as string) || "";
      }
    }

    // Send tool results back
    messages.push({ role: "user", content: toolResults });
    needsScreenshot = anyVisualTool;

    // Track progress
    const currentUrl = page.url();
    const currentEvidenceCount = evidence.length;

    if (checkProgress(currentUrl, lastUrl, currentEvidenceCount, lastEvidenceCount)) {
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

    // Auto-escalate if the agent is stuck: found the feature but can't figure out
    // how to activate it. This triggers request_guidance so the orchestrator
    // can consult Opus for creative strategies.
    if (
      goalNoProgressCount >= 3 &&
      currentActivation.hasCapability &&
      !currentActivation.hasAttempt &&
      !guidanceRequested
    ) {
      vlog.log("Activation stall: capability found but no execution attempt after 3 steps — auto-requesting guidance");
      guidanceRequested = true;
      guidanceTried = "Found feature UI/capability but unable to activate — tried navigating and inspecting but no execution attempted";
      guidanceStuckReason = "Feature page found but cannot determine how to trigger/test the feature with available inputs";
      break;
    }

    // If guidance was requested, break out to let the orchestrator handle it
    if (guidanceRequested) {
      vlog.log("Guidance requested — breaking to escalate to Opus");
      break;
    }
  }

  return {
    messages,
    guidanceRequested,
    guidanceTried,
    guidanceStuckReason,
    stepsUsed,
    inputTokens,
    outputTokens,
    llmCalls,
  };
}
