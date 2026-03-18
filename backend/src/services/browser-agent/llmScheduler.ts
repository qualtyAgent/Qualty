// ============================================
// llmScheduler.ts — Centralized rate-limited LLM request gateway
// ============================================
// ALL Anthropic API calls in the browser agent go through this scheduler.
// It controls how many requests are in flight simultaneously (max_inflight)
// and enforces minimum spacing between dispatches to avoid rate-limit bursts.
//
// The scheduler is created per verifyClaims() call via createScheduler().
// Each claim's Investigator and Judge calls are enqueued here.
// When claims run in parallel, the scheduler ensures smooth API traffic.
//
// What the scheduler does:
//   - Queue-based dispatch with concurrency control
//   - Minimum spacing + jitter between consecutive API calls
//   - Automatic retry with exponential backoff on 429/5xx errors
//   - Temporary inflight reduction after rate-limit hits
//   - Optional per-call API timeout that starts AFTER dispatch (queue-aware)
//
// What it does NOT do:
//   - Model selection (caller decides which model to use)
//   - Message construction (caller builds the full payload)

import Anthropic from '@anthropic-ai/sdk';

import { MetricsRecorder } from '../../infrastructure/metrics/metrics';
import { anthropic, LLM_BASE_SPACING, LLM_MAX_INFLIGHT, LLM_MAX_JITTER, LLM_MAX_RETRIES } from './config';

// ============================================
// Types
// ============================================

// Options passed by the caller for each LLM call.
// Maps directly to anthropic.messages.create() parameters.
export interface LLMCallOptions {
  model: string;
  max_tokens: number;
  temperature?: number;
  system: string | Anthropic.Messages.TextBlockParam[];
  messages: Anthropic.Messages.MessageParam[];
  tools?: Anthropic.Messages.Tool[];
  // Optional tool-choice contract for structured-output calls.
  // Example: force the Judge to call a single verdict tool.
  tool_choice?: Anthropic.Messages.ToolChoice;
  // Optional API timeout in milliseconds.
  // IMPORTANT: this timeout starts only when the request is DISPATCHED to Anthropic,
  // not while waiting in the scheduler queue. This avoids false "model timeout"
  // errors caused by queue backlog under multi-claim parallel runs.
  timeoutMs?: number;
  // Extended thinking budget — when set, enables the model's reasoning scratchpad.
  // Requires temperature=1 and tool_choice={type:'any'} (Anthropic API constraints).
  thinking?: { type: 'enabled'; budget_tokens: number };
  // Enable Anthropic prompt caching on the system prompt, tools, and conversation
  // prefix. Cached tokens are read at 0.1x the input price on subsequent calls.
  // The cache matches left-to-right: system → tools → messages. Only the prefix
  // that hasn't changed since the last call is cached.
  cache?: boolean;
  // Label for debug logging (e.g., "investigator-step-3", "judge", "opus-input-unlock").
  // Not used in API calls — only for scheduler-level logging.
  label?: string;
}

// Internal queue item — wraps a call with its resolve/reject callbacks.
interface QueueItem {
  options: LLMCallOptions;
  queuedAt: number; // Date.now() when call() enqueued this request
  resolve: (value: Anthropic.Messages.Message) => void;
  reject: (reason: unknown) => void;
}

// ============================================
// LLMScheduler class
// ============================================
export class LLMScheduler {
  // --- Internal state ---
  private queue: QueueItem[] = [];
  private inflight = 0;
  private lastDispatchTime = 0;
  private consecutiveErrors = 0;
  private queueMsTotal = 0;
  private apiMsTotal = 0;
  private timingSamples = 0;
  private cacheReadTokens = 0;
  private cacheWriteTokens = 0;

  // --- Tuning knobs (set from config constants) ---
  private maxInflight: number;
  private readonly baseMaxInflight: number; // Original value, used to recover after errors
  private readonly baseSpacing: number;
  private readonly maxJitter: number;
  private readonly maxRetries: number;

  constructor(
    maxInflight = LLM_MAX_INFLIGHT,
    baseSpacing = LLM_BASE_SPACING,
    maxJitter = LLM_MAX_JITTER,
    maxRetries = LLM_MAX_RETRIES,
  ) {
    this.maxInflight = maxInflight;
    this.baseMaxInflight = maxInflight;
    this.baseSpacing = baseSpacing;
    this.maxJitter = maxJitter;
    this.maxRetries = maxRetries;
  }

  // ============================================
  // call() — Public API. Enqueue an LLM request and wait for the result.
  // ============================================
  // The caller awaits this promise. Under the hood, the request is queued
  // and dispatched when a slot is available and spacing requirements are met.
  async call(options: LLMCallOptions): Promise<Anthropic.Messages.Message> {
    return new Promise<Anthropic.Messages.Message>((resolve, reject) => {
      this.queue.push({ options, queuedAt: Date.now(), resolve, reject });
      // Kick the queue processor — it will dispatch if a slot is available
      this.processQueue();
    });
  }

  // ============================================
  // processQueue() — Internal dispatcher
  // ============================================
  // Called whenever a new item is enqueued or a slot frees up.
  // Checks spacing + inflight limits before dispatching the next call.
  private processQueue(): void {
    // Nothing to dispatch
    if (this.queue.length === 0) return;

    // All slots are busy — wait for one to free up
    if (this.inflight >= this.maxInflight) return;

    // Enforce minimum spacing between dispatches.
    // Adds random jitter (0 to maxJitter ms) to prevent synchronized waves
    // when multiple claims queue calls at the same time.
    const now = Date.now();
    const timeSinceLast = now - this.lastDispatchTime;
    const requiredSpacing = this.baseSpacing + Math.random() * this.maxJitter;

    if (timeSinceLast < requiredSpacing) {
      // Schedule a retry after the remaining spacing time
      const waitMs = Math.ceil(requiredSpacing - timeSinceLast);
      setTimeout(() => this.processQueue(), waitMs);
      return;
    }

    // Dispatch the next item in the queue
    const item = this.queue.shift()!;
    const dispatchedAt = Date.now();
    const queueMs = dispatchedAt - item.queuedAt;
    this.inflight++;
    this.lastDispatchTime = dispatchedAt;

    // Fire the API call asynchronously — don't block the queue processor.
    const dispatch = async (): Promise<void> => {
      try {
        const result = await this.executeWithRetry(item.options, 0);
        const apiMs = Date.now() - dispatchedAt;
        this.queueMsTotal += queueMs;
        this.apiMsTotal += apiMs;
        this.timingSamples += 1;
        const metrics = MetricsRecorder.getInstance();
        metrics.observeLlmTiming(queueMs, apiMs, item.options.model);
        // Record token usage for throughput monitoring (tokens/second in Grafana).
        // result.usage is always present on Anthropic Message responses.
        metrics.observeTokenUsage(result.usage.input_tokens, result.usage.output_tokens, item.options.model);
        // Track prompt cache performance when caching is enabled.
        const usage = result.usage as unknown as Record<string, number>;
        const cacheRead = usage.cache_read_input_tokens || 0;
        const cacheWrite = usage.cache_creation_input_tokens || 0;
        if (item.options.cache && (cacheRead > 0 || cacheWrite > 0)) {
          this.cacheReadTokens += cacheRead;
          this.cacheWriteTokens += cacheWrite;
        }
        // Log only non-trivial queue delay to keep logs readable.
        if (item.options.label && queueMs >= 1000) {
          console.log(`[LLM] ${item.options.label}: queued ${queueMs}ms, api ${apiMs}ms`);
        }
        item.resolve(result);
      } catch (err) {
        item.reject(err);
      } finally {
        this.inflight--;
        // Process the next queued item now that a slot freed up
        this.processQueue();
      }
    };
    void dispatch();

    // Try to dispatch more items if there are slots available
    // (e.g., maxInflight=2 and only 1 was in flight)
    if (this.queue.length > 0 && this.inflight < this.maxInflight) {
      // Use setTimeout(0) to avoid stack overflow from recursive calls
      setTimeout(() => this.processQueue(), 0);
    }
  }

  // ============================================
  // executeWithRetry() — Make the actual API call with retry logic
  // ============================================
  // Retries on 429 (rate limit) and 5xx (server errors) with exponential backoff.
  // On rate-limit hits, temporarily reduces maxInflight to ease pressure.
  // On success, gradually recovers maxInflight back to the original value.
  private async executeWithRetry(options: LLMCallOptions, attempt: number): Promise<Anthropic.Messages.Message> {
    try {
      // Apply prompt caching annotations when cache=true.
      // Adds cache_control breakpoints to: system (last block), tools (last tool),
      // and messages (second-to-last message = end of conversation prefix).
      // The API caches everything up to each breakpoint. On subsequent calls with
      // the same prefix, cached tokens are read at 0.1x the input price.
      let system = options.system;
      let tools = options.tools;
      let messages = options.messages;

      if (options.cache) {
        // 1. System prompt: wrap string as TextBlockParam[] with cache_control on last block
        if (typeof system === 'string') {
          system = [{ type: 'text' as const, text: system, cache_control: { type: 'ephemeral' as const } }];
        } else if (Array.isArray(system) && system.length > 0) {
          system = [...system];
          system[system.length - 1] = { ...system[system.length - 1], cache_control: { type: 'ephemeral' as const } };
        }

        // 2. Tools: add cache_control to the last tool definition
        if (tools && tools.length > 0) {
          tools = [...tools];
          tools[tools.length - 1] = { ...tools[tools.length - 1], cache_control: { type: 'ephemeral' as const } };
        }

        // 3. Messages: add cache_control to the last block of the second-to-last message.
        // This caches the entire conversation prefix (everything except the current step).
        // Each subsequent call extends the cached prefix by one exchange.
        if (messages.length >= 3) {
          messages = [...messages];
          const prefixIdx = messages.length - 2; // second-to-last = end of previous exchange
          const prefixMsg = messages[prefixIdx];
          if (Array.isArray(prefixMsg.content) && prefixMsg.content.length > 0) {
            const content = [...(prefixMsg.content as any[])];
            content[content.length - 1] = {
              ...content[content.length - 1],
              cache_control: { type: 'ephemeral' as const },
            };
            messages[prefixIdx] = { ...prefixMsg, content };
          } else if (typeof prefixMsg.content === 'string') {
            messages[prefixIdx] = {
              ...prefixMsg,
              content: [
                { type: 'text' as const, text: prefixMsg.content, cache_control: { type: 'ephemeral' as const } },
              ],
            };
          }
        }
      }

      const requestPromise = anthropic.messages.create({
        model: options.model,
        max_tokens: options.max_tokens,
        ...(typeof options.temperature === 'number' ? { temperature: options.temperature } : {}),
        system,
        messages,
        ...(tools ? { tools } : {}),
        ...(options.tool_choice ? { tool_choice: options.tool_choice } : {}),
        ...(options.thinking ? { thinking: options.thinking } : {}),
      });

      // Queue-aware timeout: timer starts at DISPATCH time (here), not enqueue time.
      // This avoids false timeouts when the scheduler queue is backlogged.
      const response =
        typeof options.timeoutMs === 'number'
          ? await raceWithTimeout(requestPromise, options.timeoutMs, `${options.model} API timeout`)
          : await requestPromise;

      // Success — recover from any previous error state
      if (this.consecutiveErrors > 0) {
        this.consecutiveErrors = Math.max(0, this.consecutiveErrors - 1);
      }
      // Gradually restore maxInflight after recovery
      if (this.maxInflight < this.baseMaxInflight && this.consecutiveErrors === 0) {
        this.maxInflight = this.baseMaxInflight;
      }

      return response;
    } catch (err: any) {
      const status = err?.status ?? err?.statusCode;
      const isRetryable = status === 429 || (status >= 500 && status < 600);

      if (isRetryable && attempt < this.maxRetries) {
        this.consecutiveErrors++;

        // Temporarily reduce concurrency to ease API pressure.
        // Never go below 1 — we always need at least one in-flight slot.
        if (status === 429 && this.maxInflight > 1) {
          this.maxInflight = Math.max(1, this.maxInflight - 1);
        }

        // Exponential backoff: 1s, 2s, 4s (capped at 10s)
        const backoffMs = Math.min(1000 * Math.pow(2, attempt), 10_000);
        await new Promise<void>((resolve) => setTimeout(resolve, backoffMs));

        return this.executeWithRetry(options, attempt + 1);
      }

      // Non-retryable error or max retries exhausted — let the caller handle it
      throw err;
    }
  }

  getTimingSummary(): {
    calls: number;
    avgQueueMs: number;
    avgApiMs: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
  } {
    if (this.timingSamples === 0) {
      return { calls: 0, avgQueueMs: 0, avgApiMs: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
    }
    return {
      calls: this.timingSamples,
      avgQueueMs: Math.round(this.queueMsTotal / this.timingSamples),
      avgApiMs: Math.round(this.apiMsTotal / this.timingSamples),
      cacheReadTokens: this.cacheReadTokens,
      cacheWriteTokens: this.cacheWriteTokens,
    };
  }
}

// ============================================
// createScheduler() — Factory function
// ============================================
// Creates a fresh scheduler for each verifyClaims() call.
// Each run gets its own queue, inflight counter, and error state.
// This prevents one run's rate-limit issues from affecting another.
export function createScheduler(): LLMScheduler {
  return new LLMScheduler();
}

// ============================================
// raceWithTimeout — Race a promise against a timer, with cleanup
// ============================================
// Wraps Promise.race so the losing timer is always cleaned up.
// Without this, setTimeout callbacks fire after the race resolves,
// creating unhandled promise rejections in Node.js.
//
// Usage:
//   const result = await raceWithTimeout(apiCall, 30_000, 'Sonnet timeout');
function raceWithTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  // .finally() runs regardless of which promise wins — clears the timer
  // to prevent unhandled rejections from orphaned setTimeout callbacks.
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer!));
}

// Backward-compatible helper for call sites that still wrap their own promise.
// New scheduler callers should prefer options.timeoutMs so timeout starts after dispatch.
export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return raceWithTimeout(promise, ms, message);
}
