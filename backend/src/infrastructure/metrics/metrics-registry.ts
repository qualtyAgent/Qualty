// ============================================
// metrics-registry.ts — Prometheus metrics registry using prom-client
// ============================================
// Central metrics store for the entire backend. All Prometheus metrics are
// defined here and exposed via GET /api/v1/metrics. Uses the official
// `prom-client` library instead of hand-rolled stores.
//
// This is a module-level singleton (not a NestJS injectable). Prometheus
// metrics are process-scoped — each Node.js process maintains its own
// counters in memory, and Prometheus scrapes each instance separately.
// The singleton pattern is intentional and standard for Prometheus clients.
//
// Consumers call `getMetricsRegistry()` to record events, and the
// MetricsController calls `renderPrometheusMetrics()` to serve the
// Prometheus exposition text.

import * as client from 'prom-client';

// ============================================
// Histogram bucket boundaries
// ============================================

/** How long it takes to verify a single claim (5s to 3min buckets). */
const CLAIM_LATENCY_BUCKETS_MS = [5_000, 10_000, 20_000, 30_000, 45_000, 60_000, 90_000, 120_000, 180_000];

/**
 * Standard HTTP latency buckets in milliseconds.
 * Ranges from 5ms (fast cached responses) to 10s (long SSE connections).
 */
const HTTP_LATENCY_BUCKETS_MS = [5, 10, 25, 50, 100, 250, 500, 1_000, 2_500, 5_000, 10_000];

/**
 * Wraps `prom-client` with domain-specific recording methods.
 *
 * Each public method maps to a business event (run completed, claim verified,
 * LLM call finished, HTTP request handled). The methods hide prom-client's
 * label API behind simple typed parameters so callers don't need to know
 * about Prometheus internals.
 */
class MetricsRegistry {
  /** Custom registry — avoids polluting prom-client's global default registry. */
  private registry: client.Registry;

  // ---- Verification pipeline counters ----

  /** Total verification runs by final status (completed, partial_error, failed). */
  private runs: client.Counter;

  /** Total claims processed by status, reason code, and claim type. */
  private claims: client.Counter;

  /** Times the judge was called with zero evidence found. */
  private zeroEvidenceJudge: client.Counter;

  /** Times the investigator retried but found no new evidence. */
  private retryNoDelta: client.Counter;

  /** Timeouts by stage (claim, sonnet, opus_fallback). */
  private timeouts: client.Counter;

  // ---- Verification pipeline histograms/summaries ----

  /**
   * How long each claim takes to verify, in milliseconds.
   * Histogram with cumulative buckets — enables percentile queries like
   * `histogram_quantile(0.95, rate(verify_claim_latency_ms_bucket[5m]))`.
   */
  private claimLatency: client.Histogram;

  /**
   * USD cost per verification run.
   * Summary (sum + count only) — use `_sum / _count` for average cost.
   */
  private cost: client.Summary;

  // ---- LLM metrics ----

  /**
   * Time each LLM call spent waiting in the scheduler queue, in ms.
   * High values mean the concurrency limit (`LLM_MAX_INFLIGHT`) is too low.
   */
  private llmQueueWait: client.Summary;

  /** Actual Anthropic API round-trip time in ms (includes retries). */
  private llmApi: client.Summary;

  /** Average LLM calls per claim (total calls / claim count). */
  private llmCallsPerClaim: client.Summary;

  /** Total LLM calls per verification run. */
  private llmCallsPerRun: client.Summary;

  /** Total input tokens sent to Anthropic, by model. */
  private llmInputTokens: client.Counter;

  /** Total output tokens received from Anthropic, by model. */
  private llmOutputTokens: client.Counter;

  // ---- HTTP metrics ----

  /** Total HTTP requests by method, route, and status code. */
  private httpRequests: client.Counter;

  /**
   * HTTP request duration in ms, by method, route, and status code.
   * Histogram with latency buckets — enables `histogram_quantile()` for
   * p50/p95/p99 latency per endpoint.
   */
  private httpRequestDuration: client.Histogram;

  /** Number of HTTP requests currently being processed. */
  private httpInFlight: client.Gauge;

  constructor() {
    // Create a custom registry so our metrics don't mix with anything else
    // that might use prom-client's global default registry.
    this.registry = new client.Registry();

    // Collect Node.js process metrics automatically (heap, CPU, event loop
    // lag, GC, etc.). The `qualty_` prefix is prepended to all default metric
    // names, e.g. `qualty_nodejs_heap_size_used_bytes`.
    client.collectDefaultMetrics({ register: this.registry, prefix: 'qualty_' });

    // ---- Verification pipeline ----

    this.runs = new client.Counter({
      name: 'verify_runs_total',
      help: 'Total verification runs by final status',
      labelNames: ['status'],
      registers: [this.registry],
    });

    this.claims = new client.Counter({
      name: 'verify_claims_total',
      help: 'Total claims processed by status, reason code, and claim type',
      labelNames: ['status', 'reason_code', 'claim_type'],
      registers: [this.registry],
    });

    this.zeroEvidenceJudge = new client.Counter({
      name: 'verify_zero_evidence_judge_total',
      help: 'Times the judge was called with zero evidence',
      registers: [this.registry],
    });

    this.retryNoDelta = new client.Counter({
      name: 'verify_retry_no_new_evidence_total',
      help: 'Times the investigator retried without finding new evidence',
      registers: [this.registry],
    });

    this.timeouts = new client.Counter({
      name: 'verify_timeouts_total',
      help: 'Timeouts by pipeline stage',
      labelNames: ['stage'],
      registers: [this.registry],
    });

    this.claimLatency = new client.Histogram({
      name: 'verify_claim_latency_ms',
      help: 'Time to verify a single claim in milliseconds',
      buckets: CLAIM_LATENCY_BUCKETS_MS,
      registers: [this.registry],
    });

    this.cost = new client.Summary({
      name: 'verify_cost_usd',
      help: 'USD cost per verification run',
      registers: [this.registry],
    });

    // ---- LLM metrics ----

    this.llmQueueWait = new client.Summary({
      name: 'verify_llm_queue_wait_ms',
      help: 'Time spent waiting in the LLM scheduler queue in ms',
      labelNames: ['model'],
      registers: [this.registry],
    });

    this.llmApi = new client.Summary({
      name: 'verify_llm_api_ms',
      help: 'Anthropic API round-trip time in ms',
      labelNames: ['model'],
      registers: [this.registry],
    });

    this.llmCallsPerClaim = new client.Summary({
      name: 'verify_llm_calls_per_claim',
      help: 'Average number of LLM calls per claim',
      registers: [this.registry],
    });

    this.llmCallsPerRun = new client.Summary({
      name: 'verify_llm_calls_per_run',
      help: 'Total LLM calls per verification run',
      registers: [this.registry],
    });

    this.llmInputTokens = new client.Counter({
      name: 'verify_llm_input_tokens_total',
      help: 'Total input tokens sent to Anthropic by model',
      labelNames: ['model'],
      registers: [this.registry],
    });

    this.llmOutputTokens = new client.Counter({
      name: 'verify_llm_output_tokens_total',
      help: 'Total output tokens received from Anthropic by model',
      labelNames: ['model'],
      registers: [this.registry],
    });

    // ---- HTTP metrics ----

    this.httpRequests = new client.Counter({
      name: 'qualty_http_requests_total',
      help: 'Total HTTP requests by method, route, and status code',
      labelNames: ['method', 'route', 'status_code'],
      registers: [this.registry],
    });

    this.httpRequestDuration = new client.Histogram({
      name: 'qualty_http_request_duration_ms',
      help: 'HTTP request duration in milliseconds',
      labelNames: ['method', 'route', 'status_code'],
      buckets: HTTP_LATENCY_BUCKETS_MS,
      registers: [this.registry],
    });

    this.httpInFlight = new client.Gauge({
      name: 'qualty_http_requests_in_flight',
      help: 'Number of HTTP requests currently being processed',
      registers: [this.registry],
    });
  }

  // ============================================
  // Verification pipeline recording methods
  // ============================================

  /** Record a completed verification run. Status is typically 'completed', 'partial_error', or 'failed'. */
  recordRun(status: string): void {
    this.runs.inc({ status });
  }

  /** Record a single claim's final verdict. */
  recordClaim(status: string, reasonCode: string, claimType: string): void {
    this.claims.inc({ status, reason_code: reasonCode, claim_type: claimType });
  }

  /** Record how long a single claim took to verify, in milliseconds. */
  observeClaimLatency(ms: number): void {
    this.claimLatency.observe(ms);
  }

  /** Record the USD cost of a verification run. */
  observeCost(usd: number): void {
    this.cost.observe(usd);
  }

  // ============================================
  // LLM recording methods
  // ============================================

  /**
   * Record timing for a single LLM API call.
   * @param queueMs — Time the request waited in the scheduler queue before dispatch
   * @param apiMs — Actual Anthropic API round-trip time (including retries)
   * @param model — Model ID string, e.g. 'claude-sonnet-4-5-20250929'
   */
  observeLlmTiming(queueMs: number, apiMs: number, model: string): void {
    this.llmQueueWait.observe({ model }, queueMs);
    this.llmApi.observe({ model }, apiMs);
  }

  /**
   * Record token usage for a single LLM API call. Used to track
   * tokens/second for queue concurrency tuning.
   * @param inputTokens — Number of input tokens sent to Anthropic
   * @param outputTokens — Number of output tokens received from Anthropic
   * @param model — Model ID string, e.g. 'claude-sonnet-4-5-20250929'
   */
  observeTokenUsage(inputTokens: number, outputTokens: number, model: string): void {
    this.llmInputTokens.inc({ model }, inputTokens);
    this.llmOutputTokens.inc({ model }, outputTokens);
  }

  /**
   * Record aggregate LLM call counts for a verification run.
   * @param llmCalls — Total LLM calls across all claims
   * @param claimCount — Number of claims in the run (used to compute per-claim average)
   */
  observeLlmCalls(llmCalls: number, claimCount: number): void {
    this.llmCallsPerRun.observe(llmCalls);
    // Only record per-claim average when there are claims (avoid division by zero)
    if (claimCount > 0) this.llmCallsPerClaim.observe(llmCalls / claimCount);
  }

  /** Record a timeout event. Stage examples: 'claim', 'sonnet', 'opus_fallback'. */
  incTimeout(stage: string): void {
    this.timeouts.inc({ stage });
  }

  /** Record that the judge was called with zero evidence found. */
  incZeroEvidenceJudge(): void {
    this.zeroEvidenceJudge.inc();
  }

  /** Record that the investigator retried but found no new evidence. */
  incRetryNoNewEvidence(): void {
    this.retryNoDelta.inc();
  }

  // ============================================
  // HTTP recording methods
  // ============================================

  /**
   * Record an HTTP request's metrics. Called by the HttpMetricsInterceptor
   * after each request completes.
   */
  observeHttpRequest(method: string, route: string, statusCode: string, durationMs: number): void {
    const labels = { method, route, status_code: statusCode };
    this.httpRequests.inc(labels);
    this.httpRequestDuration.observe(labels, durationMs);
  }

  /** Increment the in-flight HTTP request gauge. Called when a request starts. */
  incHttpInFlight(): void {
    this.httpInFlight.inc();
  }

  /** Decrement the in-flight HTTP request gauge. Called when a request finishes. */
  decHttpInFlight(): void {
    this.httpInFlight.dec();
  }

  // ============================================
  // Prometheus exposition
  // ============================================

  /**
   * Render all registered metrics in Prometheus text exposition format.
   * Called by the MetricsController to serve GET /api/v1/metrics.
   */
  async renderPrometheus(): Promise<string> {
    return this.registry.metrics();
  }

  /**
   * Return the Content-Type header that matches the Prometheus exposition format.
   * prom-client handles versioning and content negotiation.
   */
  getContentType(): string {
    return this.registry.contentType;
  }
}

// ============================================
// Module-level singleton + exports
// ============================================
// Every file that needs to record metrics imports `getMetricsRegistry()`.
// The singleton is created once at module load time and lives for the
// entire process lifetime.

const metrics = new MetricsRegistry();

/** Get the shared MetricsRegistry singleton. */
export const getMetricsRegistry = (): MetricsRegistry => metrics;

/**
 * Render all Prometheus metrics as plain text. Convenience wrapper
 * used by the MetricsController.
 */
export const renderPrometheusMetrics = async (): Promise<string> => {
  return metrics.renderPrometheus();
};
