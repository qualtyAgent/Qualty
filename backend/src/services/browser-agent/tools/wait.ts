// ============================================
// tools/wait.ts — Pause investigation to let async content render
// ============================================
// The investigator has no way to pause and let async content finish rendering.
// When it triggers an action that produces a delayed response (e.g. typing a chat
// message that triggers a streaming AI reply), the only option was snapshot_interactive
// — which takes a snapshot immediately. If content hasn't rendered yet, the hash is
// unchanged and the no-progress detector kills the investigation.
//
// This tool pauses for a specified duration, then returns. The next step's automatic
// snapshot captures the final rendered state.
//
// Guards:
// - Per-call cap: MAX_WAIT_MS (10 seconds)
// - Per-claim cumulative cap: MAX_CUMULATIVE_WAIT_MS (25 seconds)

import { VLog } from '../logger';
import { ToolResult } from './executeTool';

/** Maximum wait duration per single call (milliseconds). */
export const MAX_WAIT_MS = 10_000;

/** Maximum cumulative wait time per claim across all wait calls (milliseconds). */
export const MAX_CUMULATIVE_WAIT_MS = 25_000;

/**
 * Execute the wait tool — pauses for a specified duration to let async content
 * finish rendering (streaming responses, delayed API results, animations).
 *
 * @param toolInput — LLM-provided input with `ms` field (desired wait in milliseconds)
 * @param cumulativeWaitMs — total milliseconds already waited during this claim
 * @param vlog — structured logger for investigation logs
 * @returns Object with the tool result and how many ms were actually waited
 */
export const executeWait = async (
  toolInput: Record<string, unknown>,
  cumulativeWaitMs: number,
  vlog: VLog,
): Promise<{ result: ToolResult; waitedMs: number }> => {
  const requestedMs = typeof toolInput.ms === 'number' ? toolInput.ms : 0;

  // --- Cumulative cap check ---
  // If the per-claim wait budget is exhausted, return immediately with a message.
  // This prevents the LLM from burning the entire 120s claim budget on waiting.
  if (cumulativeWaitMs >= MAX_CUMULATIVE_WAIT_MS) {
    vlog.log(
      `  [wait] Wait budget exhausted (${cumulativeWaitMs}ms / ${MAX_CUMULATIVE_WAIT_MS}ms) — returning immediately`,
    );
    return {
      result: {
        text:
          `Wait budget exhausted (${cumulativeWaitMs}ms used of ${MAX_CUMULATIVE_WAIT_MS}ms max). ` +
          `Proceed with investigation — take a snapshot to see current page state.`,
        guidanceRequested: false,
      },
      waitedMs: 0,
    };
  }

  // --- Per-call clamp ---
  // Clamp requested wait to the per-call maximum, and don't exceed the remaining budget.
  const remainingBudget = MAX_CUMULATIVE_WAIT_MS - cumulativeWaitMs;
  const clampedMs = Math.min(Math.max(0, requestedMs), MAX_WAIT_MS, remainingBudget);

  if (clampedMs <= 0) {
    vlog.log(`  [wait] Requested ${requestedMs}ms but clamped to 0 — returning immediately`);
    return {
      result: {
        text: 'Wait skipped (0ms). Take a snapshot to see current page state.',
        guidanceRequested: false,
      },
      waitedMs: 0,
    };
  }

  vlog.log(`  [wait] Waiting ${clampedMs}ms (requested: ${requestedMs}ms, cumulative: ${cumulativeWaitMs}ms)`);

  // Actually pause — this yields to the event loop so the page can render.
  await new Promise((resolve) => setTimeout(resolve, clampedMs));

  const newCumulative = cumulativeWaitMs + clampedMs;
  vlog.log(`  [wait] Done. Cumulative wait: ${newCumulative}ms / ${MAX_CUMULATIVE_WAIT_MS}ms`);

  return {
    result: {
      text:
        `Waited ${clampedMs}ms. Take a snapshot to see updated content. ` +
        `Wait budget: ${newCumulative}/${MAX_CUMULATIVE_WAIT_MS}ms used.`,
      guidanceRequested: false,
    },
    waitedMs: clampedMs,
  };
};
