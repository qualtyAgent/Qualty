/**
 * Application-level metrics recorder — domain-specific counters, histograms,
 * summaries, and gauges for verification runs, LLM calls, and HTTP traffic.
 *
 * Each public method maps to a business event (run completed, claim verified,
 * LLM call finished, HTTP request handled). The methods hide prom-client's
 * label API behind simple typed parameters so callers don't need to know
 * about Prometheus internals.
 *
 * Uses the singleton pattern — call `MetricsRecorder.getInstance()` to get the
 * shared instance. Prometheus metrics are process-scoped, so each Node.js
 * process maintains its own counters in memory and Prometheus scrapes each
 * instance separately.
 */

import * as client from 'prom-client';

import { registry } from './prometheus';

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
 * Singleton that wraps prom-client with domain-specific recording methods.
 *
 * All metrics are registered against the shared `registry` from `prometheus.ts`
 * so they appear alongside default Node.js process metrics when Prometheus
 * scrapes `/api/v1/metrics`.
 *
 * @example
 *   // One-off call (fine for isolated recording sites):
 *   MetricsRecorder.getInstance().incTimeout('claim');
 *
 *   // Multiple calls in the same scope — extract instance first:
 *   const metrics = MetricsRecorder.getInstance();
 *   metrics.recordRun('completed');
 *   metrics.observeCost(totalCost);
 *   metrics.observeLlmCalls(totalCalls, claimCount);
 */
export class MetricsRecorder {
  /** Singleton instance, lazily created on first `getInstance()` call. */
  private static instance: MetricsRecorder;

  /**
   * Get the shared MetricsRecorder singleton. Creates it on first call.
   * Every file that needs to record metrics calls this method.
   */
  static getInstance(): MetricsRecorder {
    if (!MetricsRecorder.instance) {
      MetricsRecorder.instance = new MetricsRecorder();
    }

    return MetricsRecorder.instance;
  }

  // ---- Verification pipeline counters ----

  /** Total verification runs by final status (completed, partial_error, failed). */
  private runs: client.Counter;

  /** Total claims processed by status, reason code, and claim type. */
  private claims: client.Counter;

  /** Times the judge was called with zero evidence found. */
  private zeroEvidenceJudge: client.Counter;

  /** Times the investigator retried but found no new evidence. */
  private retryNoDelta: client.Counter;

  /** Timeouts by stage (claim, primary, fallback). */
  private timeouts: client.Counter;

  /** BullMQ job failures — `final=true` means all retries exhausted. */
  private jobFailures: client.Counter;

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

  // ---- Monitor metrics ----

  /** Total monitor events dropped because the queue was full. */
  private monitorEventsDropped: client.Counter;

  /** Current number of events waiting in the monitor queue. */
  private monitorQueueDepth: client.Gauge;

  /** Current number of tokens in the trade watcher watchlist. */
  private monitorWatchlistSize: client.Gauge;

  /** Number of times the oldest token was evicted to make room in the watchlist. */
  private monitorWatchlistOverflowEvictions: client.Counter;

  /** Seconds since the last event was received from the PumpPortal WebSocket. */
  private monitorPumpPortalIdleSeconds: client.Gauge;

  // ---- Twitter agent / SocialData metrics ----

  /** SocialData unavailable responses (402, post-retry 5xx, or post-retry network failure). */
  private socialDataUnavailable: client.Counter;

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

  /** Private — use `MetricsRecorder.getInstance()` instead of `new`. */
  private constructor() {
    // ---- Verification pipeline ----

    this.runs = new client.Counter({
      name: 'verify_runs_total',
      help: 'Total verification runs by final status',
      labelNames: ['status'],
      registers: [registry],
    });

    this.claims = new client.Counter({
      name: 'verify_claims_total',
      help: 'Total claims processed by status, reason code, and claim type',
      labelNames: ['status', 'reason_code', 'claim_type'],
      registers: [registry],
    });

    this.zeroEvidenceJudge = new client.Counter({
      name: 'verify_zero_evidence_judge_total',
      help: 'Times the judge was called with zero evidence',
      registers: [registry],
    });

    this.retryNoDelta = new client.Counter({
      name: 'verify_retry_no_new_evidence_total',
      help: 'Times the investigator retried without finding new evidence',
      registers: [registry],
    });

    this.timeouts = new client.Counter({
      name: 'verify_timeouts_total',
      help: 'Timeouts by pipeline stage',
      labelNames: ['stage'],
      registers: [registry],
    });

    this.jobFailures = new client.Counter({
      name: 'verify_job_failures_total',
      help: 'BullMQ verification job failures (final=true means all retries exhausted)',
      labelNames: ['final'],
      registers: [registry],
    });

    this.claimLatency = new client.Histogram({
      name: 'verify_claim_latency_ms',
      help: 'Time to verify a single claim in milliseconds',
      buckets: CLAIM_LATENCY_BUCKETS_MS,
      registers: [registry],
    });

    this.cost = new client.Summary({
      name: 'verify_cost_usd',
      help: 'USD cost per verification run',
      registers: [registry],
    });

    // ---- LLM metrics ----

    this.llmQueueWait = new client.Summary({
      name: 'verify_llm_queue_wait_ms',
      help: 'Time spent waiting in the LLM scheduler queue in ms',
      labelNames: ['model'],
      registers: [registry],
    });

    this.llmApi = new client.Summary({
      name: 'verify_llm_api_ms',
      help: 'Anthropic API round-trip time in ms',
      labelNames: ['model'],
      registers: [registry],
    });

    this.llmCallsPerClaim = new client.Summary({
      name: 'verify_llm_calls_per_claim',
      help: 'Average number of LLM calls per claim',
      registers: [registry],
    });

    this.llmCallsPerRun = new client.Summary({
      name: 'verify_llm_calls_per_run',
      help: 'Total LLM calls per verification run',
      registers: [registry],
    });

    this.llmInputTokens = new client.Counter({
      name: 'verify_llm_input_tokens_total',
      help: 'Total input tokens sent to Anthropic by model',
      labelNames: ['model'],
      registers: [registry],
    });

    this.llmOutputTokens = new client.Counter({
      name: 'verify_llm_output_tokens_total',
      help: 'Total output tokens received from Anthropic by model',
      labelNames: ['model'],
      registers: [registry],
    });

    // ---- Monitor metrics ----

    this.monitorEventsDropped = new client.Counter({
      name: 'monitor_events_dropped_total',
      help: 'Total monitor events dropped because the processing queue was full',
      registers: [registry],
    });

    this.monitorQueueDepth = new client.Gauge({
      name: 'monitor_queue_depth',
      help: 'Current number of events waiting in the monitor processing queue',
      registers: [registry],
    });

    this.monitorWatchlistSize = new client.Gauge({
      name: 'monitor_watchlist_size',
      help: 'Current number of tokens in the trade watcher watchlist',
      registers: [registry],
    });

    this.monitorWatchlistOverflowEvictions = new client.Counter({
      name: 'monitor_watchlist_overflow_evictions_total',
      help: 'Number of times the oldest token was evicted to make room in the watchlist',
      registers: [registry],
    });

    this.monitorPumpPortalIdleSeconds = new client.Gauge({
      name: 'monitor_pump_portal_seconds_since_last_event',
      help: 'Seconds since the last event was received from the PumpPortal WebSocket',
      registers: [registry],
    });

    this.socialDataUnavailable = new client.Counter({
      name: 'verify_socialdata_unavailable_total',
      help: 'SocialData unavailable responses (402, post-retry 5xx, or post-retry network failure)',
      registers: [registry],
    });

    // ---- HTTP metrics ----

    this.httpRequests = new client.Counter({
      name: 'backend_http_requests_total',
      help: 'Total HTTP requests by method, route, and status code',
      labelNames: ['method', 'route', 'status_code'],
      registers: [registry],
    });

    this.httpRequestDuration = new client.Histogram({
      name: 'backend_http_request_duration_ms',
      help: 'HTTP request duration in milliseconds',
      labelNames: ['method', 'route', 'status_code'],
      buckets: HTTP_LATENCY_BUCKETS_MS,
      registers: [registry],
    });

    this.httpInFlight = new client.Gauge({
      name: 'backend_http_requests_in_flight',
      help: 'Number of HTTP requests currently being processed',
      registers: [registry],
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
   * @param model — Model ID string, e.g. 'claude-sonnet-4-6'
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
   * @param model — Model ID string, e.g. 'claude-sonnet-4-6'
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

  /** Record a timeout event. Stage examples: 'claim', 'primary', 'fallback'. */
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

  /**
   * Record a BullMQ job failure.
   * @param isFinal - True when all retry attempts are exhausted (permanent failure)
   */
  incJobFailure(isFinal: boolean): void {
    this.jobFailures.inc({ final: String(isFinal) });
  }

  // ============================================
  // Monitor recording methods
  // ============================================

  /** Record that a monitor event was dropped because the queue was full. */
  incMonitorEventDropped(): void {
    this.monitorEventsDropped.inc();
  }

  /** Set the current monitor queue depth. */
  setMonitorQueueDepth(depth: number): void {
    this.monitorQueueDepth.set(depth);
  }

  /** Set the current trade watcher watchlist size. */
  setMonitorWatchlistSize(size: number): void {
    this.monitorWatchlistSize.set(size);
  }

  /** Record a watchlist overflow eviction (oldest token evicted to make room). */
  incMonitorWatchlistOverflowEviction(): void {
    this.monitorWatchlistOverflowEvictions.inc();
  }

  /** Set the seconds elapsed since the last PumpPortal WS event (0 means just received). */
  setPumpPortalSecondsSinceLastEvent(seconds: number): void {
    this.monitorPumpPortalIdleSeconds.set(seconds);
  }

  // ============================================
  // Twitter agent / SocialData recording methods
  // ============================================

  /** Record an unavailable SocialData response (402, post-retry 5xx, or post-retry network failure). */
  incSocialDataUnavailable(): void {
    this.socialDataUnavailable.inc();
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
}
