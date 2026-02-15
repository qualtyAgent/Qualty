// ============================================
// investigator.ts — Autonomous browser exploration loop
// ============================================
// Runs the Sonnet-powered Investigator agent in a loop, executing tools
// and gathering structured evidence. Returns when steps are exhausted,
// guidance is requested, or the agent has gathered enough evidence.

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

// Internal types
import { EvidenceArtifact, VerifyClaim } from "./types";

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

  // Guidance request state
  let guidanceRequested = false;
  let guidanceTried = "";
  let guidanceStuckReason = "";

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

    // Build the user message for this step
    const evidenceSoFar =
      evidence.length > 0
        ? evidence
            .map((e, i) => `[${i}] ${e.type}/${e.strength}: ${e.claim_fragment} — ${e.payload.slice(0, 100)}`)
            .join("\n")
        : "No evidence gathered yet.";

    if (needsScreenshot) {
      const [screenshot, dom] = await Promise.all([takeScreenshot(page), extractDOM(page)]);

      // Log aria snapshot size for this step (helps track token usage per step)
      const domChars = dom.length;
      const domTruncated = dom.includes("[... truncated");
      vlog.log(`Aria snapshot: ${domChars} chars${domTruncated ? " (TRUNCATED)" : ""}`);

      // Strip old screenshots to keep context lean
      for (const msg of messages) {
        if (msg.role === "user" && Array.isArray(msg.content)) {
          msg.content = msg.content.map((block) =>
            block.type === "image" ? { type: "text" as const, text: "[previous screenshot]" } : block,
          );
        }
      }

      const userText = `Step ${stepsUsed}/${totalBudget}\n\nDOM:\n${dom}\n\nEvidence gathered so far:\n${evidenceSoFar}`;
      messages.push({
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: screenshot } },
          { type: "text", text: userText },
        ],
      });
    } else {
      const userText = `Step ${stepsUsed}/${totalBudget} (page unchanged)\n\nEvidence gathered so far:\n${evidenceSoFar}`;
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

    // Execute tool calls
    const toolResults: Anthropic.Messages.ToolResultBlockParam[] = [];
    let anyVisualTool = false;

    for (const toolUse of toolUses) {
      const { text: toolResult, guidanceRequested: guidance } = await executeTool(
        page,
        context,
        toolUse.name,
        toolUse.input as Record<string, unknown>,
        evidence,
        vlog,
      );

      toolResults.push({ type: "tool_result", tool_use_id: toolUse.id, content: toolResult });

      if (!NON_VISUAL_TOOLS.has(toolUse.name)) anyVisualTool = true;

      if (guidance) {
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
