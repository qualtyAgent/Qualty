/**
 * @module Browser agent Langfuse trace visualization.
 *
 * Thin wrapper around the Langfuse SDK that manages the trace hierarchy
 * for a single `verifyClaims()` run. Each claim gets its own trace, grouped
 * under a shared Langfuse session (by jobId). This allows
 * individual claim evaluation/annotation in the Langfuse UI while keeping
 * all claims from one run viewable together in the Sessions tab.
 *
 * When Langfuse is disabled (no env vars), {@link BrowserAgentTracer.create}
 * returns `null` and all instrumentation code becomes a no-op — zero overhead.
 *
 * Hierarchy:
 * ```
 * session (jobId)
 * ├── trace (claim-1: "FomoBid last-buyer-wins...")
 * │   ├── span (investigation)
 * │   │   ├── span (step-1)
 * │   │   │   ├── generation (investigator-step-1)  ← LLM call
 * │   │   │   └── span (tool: click)                ← tool execution
 * │   │   └── span (step-2) ...
 * │   ├── generation (judge)                         ← Judge LLM call
 * │   └── generation (opus-advisor)                  ← Opus LLM call (if used)
 * ├── trace (claim-2) ...
 * └── trace (claim-3) ...
 * ```
 */

import type { Langfuse, LangfuseGenerationClient, LangfuseSpanClient, LangfuseTraceClient } from 'langfuse';

import { CONFIG } from '../../config';
import { redactSensitiveData } from '../../infrastructure/langfuse/sanitize';

/**
 * Union type for Langfuse objects that can parent spans and generations.
 * Claim traces are {@link LangfuseTraceClient}, while nested spans are {@link LangfuseSpanClient}.
 */
export type TraceNode = LangfuseTraceClient | LangfuseSpanClient;

export interface GenerationOptions {
  input?: unknown;
  metadata?: Record<string, unknown>;
}

/**
 * Manages the Langfuse trace hierarchy for one browser agent verification run.
 *
 * Each claim gets its own trace (independently viewable/evaluable in the
 * Langfuse UI), grouped under a shared session so all claims from the same
 * run appear together in the Sessions tab.
 */
export class BrowserAgentTracer {
  /** The shared Langfuse client from {@link LangfuseClientService}. */
  private langfuse: Langfuse;

  /** Session ID shared across all claim traces in this run. */
  private sessionId: string;

  /** Metadata attached to every claim trace (websiteUrl, claimCount, jobId, tokenAddress, etc.). */
  private metadata: Record<string, unknown>;

  /** Use {@link BrowserAgentTracer.create} instead — returns `null` when disabled. */
  private constructor(langfuse: Langfuse, sessionId: string, metadata: Record<string, unknown>) {
    this.langfuse = langfuse;
    this.sessionId = sessionId;
    this.metadata = metadata;
  }

  /**
   * Factory that returns a tracer or `null` if the Langfuse client is not available.
   * Called once at the top of `verifyClaims()` to set up session-level config.
   *
   * @param langfuse — Langfuse client from {@link LangfuseClientService.getClient}.
   *   `null` when tracing is disabled (no env vars).
   * @param jobId — BullMQ job ID. Used as the session ID so traces can be
   *   found by the same ID visible in the app UI.
   * @param tokenAddress — Solana token address, stored in trace metadata
   *   for easy filtering.
   */
  static create(
    langfuse: Langfuse | null,
    websiteUrl: string,
    runId: string,
    claimCount: number,
    jobId: string,
    tokenAddress?: string,
  ): BrowserAgentTracer | null {
    if (!langfuse) return null;

    // Use jobId as sessionId — groups all claim traces from this job
    // together in the Langfuse Sessions view.
    const metadata: Record<string, unknown> = {
      websiteUrl,
      claimCount,
      runId,
      jobId,
      ...(tokenAddress ? { tokenAddress } : {}),
    };

    return new BrowserAgentTracer(langfuse, jobId, metadata);
  }

  /**
   * Creates a new Langfuse trace for a single claim, grouped under the session.
   * Returns a {@link LangfuseTraceClient} that serves as the root parent for all
   * investigation spans, LLM generations, and tool calls within this claim.
   */
  createClaimVerificationTrace(
    claimIndex: number,
    claimText: string,
    passCondition: string,
    extra?: { lanes?: string[]; adapter?: string | null },
  ): LangfuseTraceClient {
    return this.langfuse.trace({
      name: `claim-${claimIndex + 1}: ${claimText.slice(0, 60)}`,
      sessionId: this.sessionId,
      // Input is displayed in the Langfuse session view alongside Output,
      // making it easy to see which website/token a session belongs to.
      input: {
        websiteUrl: this.metadata.websiteUrl,
        ...(this.metadata.tokenAddress ? { tokenAddress: this.metadata.tokenAddress } : {}),
        claim: claimText,
        passCondition,
      },
      metadata: {
        ...this.metadata,
        claimIndex,
        claimText,
        ...(extra?.lanes ? { lanes: extra.lanes } : {}),
        ...(extra?.adapter ? { adapter: extra.adapter } : {}),
      },
      tags: ['verification', 'claim'],
    });
  }

  /** Wraps the investigator loop within a claim. */
  spanInvestigation(parent: TraceNode): LangfuseSpanClient {
    return parent.span({ name: 'investigation' });
  }

  /** Wraps one investigator step (LLM call + tool execution). */
  spanStep(investigationSpan: LangfuseSpanClient, stepNum: number): LangfuseSpanClient {
    return investigationSpan.span({ name: `step-${stepNum}` });
  }

  /**
   * Creates an LLM generation span (for Investigator, Judge, Opus Advisor).
   * Call `.end()` on the returned object after the LLM responds, passing:
   * `generation.end({ output: responseContent, usage: { inputTokens, outputTokens } })`
   */
  generation(parent: TraceNode, name: string, model: string, options?: GenerationOptions): LangfuseGenerationClient {
    const metadata: Record<string, unknown> = options?.metadata
      ? (redactSensitiveData(options.metadata) as Record<string, unknown>)
      : {};
    const inputPayload = options?.input !== undefined ? redactSensitiveData(options.input) : undefined;

    return parent.generation({
      name,
      model,
      ...(options?.input !== undefined ? { input: inputPayload } : {}),
      ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
    });
  }

  /** Wraps a single tool execution within an investigator step. */
  spanTool(stepSpan: LangfuseSpanClient, toolName: string, toolInput: Record<string, unknown>): LangfuseSpanClient {
    return stepSpan.span({
      name: `tool: ${toolName}`,
      input: toolInput,
    });
  }

  /** Flushes all buffered trace events to Langfuse. Fire-and-forget. */
  flush(): void {
    this.langfuse.flushAsync().catch(() => {});
  }

  /** Returns the Langfuse UI URL for this session (all claim traces grouped). */
  getSessionUrl(): string {
    return `${CONFIG.langfuse.baseUrl}/sessions/${encodeURIComponent(this.sessionId)}`;
  }
}
