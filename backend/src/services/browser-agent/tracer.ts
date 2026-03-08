// ============================================
// tracer.ts — VerifyTracer for Langfuse agent trace visualization
// ============================================
// Thin wrapper around the Langfuse SDK that manages the trace/span hierarchy
// for a single verifyClaims() run. Every verification run creates one trace,
// with nested spans for claims, investigation steps, LLM generations, and
// tool calls.
//
// When Langfuse is disabled (no env vars), VerifyTracer.create() returns null
// and all instrumentation code becomes a no-op — zero overhead.
//
// Hierarchy:
//   trace (verify: www-fomo-bid)
//   ├── span (preflight)
//   ├── span (claim-1: "FomoBid last-buyer-wins...")
//   │   ├── span (investigation)
//   │   │   ├── span (step-1)
//   │   │   │   ├── generation (investigator-step-1)  ← LLM call
//   │   │   │   └── span (tool: click)                ← tool execution
//   │   │   └── span (step-2) ...
//   │   └── generation (judge)                         ← Judge LLM call
//   └── span (claim-2) ...

import type { LangfuseGenerationClient, LangfuseSpanClient, LangfuseTraceClient } from 'langfuse';

import { getLangfuse } from '../../utils/langfuse';

const SENSITIVE_KEY_PATTERN =
  /(api[-_]?key|secret|token|authorization|password|private[-_]?key|mnemonic|seed|signature)/i;
const SENSITIVE_INLINE_PATTERNS = [/sk-lf-[a-z0-9-]{8,}/gi, /pk-lf-[a-z0-9-]{8,}/gi, /Bearer\s+[A-Za-z0-9._-]{8,}/gi];

export interface GenerationOptions {
  input?: unknown;
  metadata?: Record<string, unknown>;
}

function isLikelyBase64Blob(value: string): boolean {
  if (value.length < 160) return false;
  const compact = value.replace(/\s+/g, '');
  if (compact.length < 160 || compact.length % 4 !== 0) return false;
  return /^[A-Za-z0-9+/=]+$/.test(compact);
}

function sanitizeString(value: string, key: string): string {
  if (SENSITIVE_KEY_PATTERN.test(key)) {
    return `[REDACTED:${key}]`;
  }
  if (key.toLowerCase() === 'data' && isLikelyBase64Blob(value)) {
    return `[OMITTED_BASE64 length=${value.length}]`;
  }
  const inlineRedacted = SENSITIVE_INLINE_PATTERNS.reduce((acc, pattern) => acc.replace(pattern, '[REDACTED]'), value);
  if (isLikelyBase64Blob(inlineRedacted)) {
    return `[OMITTED_BASE64 length=${inlineRedacted.length}]`;
  }
  return inlineRedacted;
}

function sanitizeValue(value: unknown, key: string = 'root', seen: WeakSet<object> = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') {
    return sanitizeString(value, key);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, key, seen));
  }

  if (typeof value === 'object') {
    if (seen.has(value as object)) return '[CIRCULAR_REF]';
    seen.add(value as object);

    const result: Record<string, unknown> = {};
    for (const [entryKey, entryValue] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(entryKey)) {
        result[entryKey] = `[REDACTED:${entryKey}]`;
      } else {
        result[entryKey] = sanitizeValue(entryValue, entryKey, seen);
      }
    }
    return result;
  }

  return String(value);
}

export function sanitizeLangfusePayload(value: unknown): unknown {
  return sanitizeValue(value);
}

// ============================================
// VerifyTracer — manages Langfuse trace hierarchy for one verification run
// ============================================
export class VerifyTracer {
  // The root trace for this verification run
  private trace: LangfuseTraceClient;

  // Private constructor — use VerifyTracer.create() instead.
  // This ensures null is returned when Langfuse is disabled.
  private constructor(trace: LangfuseTraceClient) {
    this.trace = trace;
  }

  // ============================================
  // create — Factory method that returns a tracer or null if disabled
  // ============================================
  // Called once at the top of verifyClaims() to start a new trace.
  // Returns null if Langfuse env vars are not configured.
  static create(websiteUrl: string, runId: string, claimCount: number): VerifyTracer | null {
    const langfuse = getLangfuse();
    if (!langfuse) return null;

    // Extract hostname for a readable trace name (e.g., "verify: www-fomo-bid")
    let host = websiteUrl;
    try {
      host = new URL(websiteUrl.startsWith('http') ? websiteUrl : 'https://' + websiteUrl).hostname;
    } catch {
      /* use raw URL */
    }

    const trace = langfuse.trace({
      name: `verify: ${host}`,
      metadata: { websiteUrl, claimCount },
      tags: ['verification'],
      sessionId: runId,
    });

    return new VerifyTracer(trace);
  }

  // ============================================
  // spanPreflight — Wraps the preflight analysis stage
  // ============================================
  // Returns a span that should be .end()'d when preflight completes.
  spanPreflight(): LangfuseSpanClient {
    return this.trace.span({ name: 'preflight' });
  }

  // ============================================
  // spanClaim — Wraps one claim's full pipeline (investigation + judge)
  // ============================================
  // claimIndex is 0-based, claimText is the claim string (truncated for display).
  // extra: optional metadata like lanes and adapter ID for Langfuse visibility.
  spanClaim(
    claimIndex: number,
    claimText: string,
    extra?: { lanes?: string[]; adapter?: string | null },
  ): LangfuseSpanClient {
    return this.trace.span({
      name: `claim-${claimIndex + 1}: ${claimText.slice(0, 60)}`,
      metadata: {
        claimIndex,
        claimText,
        ...(extra?.lanes ? { lanes: extra.lanes } : {}),
        ...(extra?.adapter ? { adapter: extra.adapter } : {}),
      },
    });
  }

  // ============================================
  // spanInvestigation — Wraps the investigator loop within a claim
  // ============================================
  spanInvestigation(claimSpan: LangfuseSpanClient): LangfuseSpanClient {
    return claimSpan.span({ name: 'investigation' });
  }

  // ============================================
  // spanStep — Wraps one investigator step (LLM call + tool execution)
  // ============================================
  spanStep(investigationSpan: LangfuseSpanClient, stepNum: number): LangfuseSpanClient {
    return investigationSpan.span({ name: `step-${stepNum}` });
  }

  // ============================================
  // generation — Creates an LLM generation (for Investigator, Judge, Opus Input Unlock)
  // ============================================
  // Call .end() on the returned object after the LLM responds, passing:
  //   generation.end({ output: responseContent, usage: { inputTokens, outputTokens } })
  //
  // parent: the span this generation belongs to (step span, claim span, etc.)
  // name: descriptive label (e.g., "investigator-step-3", "judge", "opus-input-unlock")
  // model: the model ID (e.g., "claude-sonnet-4-6")
  generation(
    parent: LangfuseSpanClient,
    name: string,
    model: string,
    options?: GenerationOptions,
  ): LangfuseGenerationClient {
    const metadata: Record<string, unknown> = options?.metadata
      ? (sanitizeLangfusePayload(options.metadata) as Record<string, unknown>)
      : {};
    const inputPayload = options?.input !== undefined ? sanitizeLangfusePayload(options.input) : undefined;

    return parent.generation({
      name,
      model,
      ...(options?.input !== undefined ? { input: inputPayload } : {}),
      ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
    });
  }

  // ============================================
  // spanTool — Wraps a single tool execution within a step
  // ============================================
  // Returns a span. Call .end() after the tool returns with the result.
  spanTool(stepSpan: LangfuseSpanClient, toolName: string, toolInput: Record<string, unknown>): LangfuseSpanClient {
    return stepSpan.span({
      name: `tool: ${toolName}`,
      input: toolInput,
    });
  }

  // ============================================
  // endTrace — Close the root trace with final results
  // ============================================
  // Called in the finally block of verifyClaims() with the aggregated output.
  endTrace(output: Record<string, unknown>): void {
    this.trace.update({ output });
  }

  // ============================================
  // getTraceUrl — Returns the Langfuse UI URL for this trace
  // ============================================
  // Useful for logging so developers can click directly to the trace.
  getTraceUrl(): string {
    const baseUrl = process.env.LANGFUSE_BASE_URL || 'http://localhost:3002';
    return `${baseUrl}/trace/${this.trace.id}`;
  }
}
