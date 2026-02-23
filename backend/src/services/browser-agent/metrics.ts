// ============================================
// metrics.ts — In-memory Prometheus-compatible metrics + runtime telemetry
// ============================================

import { VLog } from './logger';

type LabelMap = Record<string, string>;

interface MetricPoint {
  labels: LabelMap;
  value: number;
}

const CLAIM_LATENCY_HISTOGRAM_BUCKETS_MS = [5_000, 10_000, 20_000, 30_000, 45_000, 60_000, 90_000, 120_000, 180_000];

let httpRequestsInFlight = 0;
let eventLoopLagMs = 0;
let eventLoopLagMaxMs = 0;
let expectedTick = Date.now() + 1000;

const eventLoopTimer = setInterval(() => {
  const now = Date.now();
  const lag = Math.max(0, now - expectedTick);
  eventLoopLagMs = lag;
  if (lag > eventLoopLagMaxMs) eventLoopLagMaxMs = lag;
  expectedTick = now + 1000;
}, 1000);

if (typeof eventLoopTimer.unref === 'function') eventLoopTimer.unref();

function labelKey(labels: LabelMap): string {
  return Object.entries(labels)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join(',');
}

function labelsToPrometheus(labels: LabelMap): string {
  const entries = Object.entries(labels);
  if (entries.length === 0) return '';
  const parts = entries.map(([k, v]) => `${k}="${v.replace(/"/g, '\\"')}"`);
  return `{${parts.join(',')}}`;
}

function normalizeHttpMethod(method: string): string {
  const normalized = method.trim().toUpperCase();
  if (!normalized) return 'UNKNOWN';
  const allowed = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD']);
  return allowed.has(normalized) ? normalized : 'OTHER';
}

function normalizeStatusCode(statusCode: number): string {
  if (!Number.isFinite(statusCode) || statusCode <= 0) return '000';
  return String(Math.trunc(statusCode));
}

function normalizeRoute(route: string): string {
  const noQuery = (route || 'unknown').split('?')[0];
  const cleanRoute = noQuery
    .split('/')
    .map((segment) => {
      if (!segment) return segment;
      if (/^\d+$/.test(segment)) return ':id';
      if (/^[0-9a-fA-F]{8,}$/.test(segment)) return ':id';
      if (/^[1-9A-HJ-NP-Za-km-z]{24,}$/.test(segment)) return ':id';
      return segment;
    })
    .join('/');

  return cleanRoute.slice(0, 160) || 'unknown';
}

class CounterStore {
  private values = new Map<string, MetricPoint>();

  inc(labels: LabelMap, by = 1): void {
    const key = labelKey(labels);
    const current = this.values.get(key);
    if (current) {
      current.value += by;
      return;
    }
    this.values.set(key, { labels, value: by });
  }

  entries(): MetricPoint[] {
    return [...this.values.values()];
  }
}

class HistogramStore {
  private values = new Map<string, { labels: LabelMap; sum: number; count: number }>();

  observe(labels: LabelMap, value: number): void {
    const key = labelKey(labels);
    const current = this.values.get(key);
    if (current) {
      current.sum += value;
      current.count += 1;
      return;
    }
    this.values.set(key, { labels, sum: value, count: 1 });
  }

  entries(): Array<{ labels: LabelMap; sum: number; count: number }> {
    return [...this.values.values()];
  }
}

class BucketHistogramStore {
  private values = new Map<string, { labels: LabelMap; sum: number; count: number; cumulativeBuckets: number[] }>();

  constructor(private readonly buckets: number[]) {}

  observe(labels: LabelMap, value: number): void {
    const key = labelKey(labels);
    const current = this.values.get(key);
    if (current) {
      current.sum += value;
      current.count += 1;
      for (let i = 0; i < this.buckets.length; i++) {
        if (value <= this.buckets[i]) current.cumulativeBuckets[i] += 1;
      }
      current.cumulativeBuckets[this.buckets.length] += 1; // +Inf bucket
      return;
    }

    const cumulativeBuckets = new Array(this.buckets.length + 1).fill(0);
    for (let i = 0; i < this.buckets.length; i++) {
      if (value <= this.buckets[i]) cumulativeBuckets[i] += 1;
    }
    cumulativeBuckets[this.buckets.length] += 1;

    this.values.set(key, {
      labels,
      sum: value,
      count: 1,
      cumulativeBuckets,
    });
  }

  entries(): Array<{ labels: LabelMap; sum: number; count: number; cumulativeBuckets: number[] }> {
    return [...this.values.values()];
  }

  getBuckets(): number[] {
    return this.buckets;
  }
}

class BrowserAgentMetrics {
  private runs = new CounterStore();
  private claims = new CounterStore();
  private claimLatency = new HistogramStore();
  private claimLatencyHistogram = new BucketHistogramStore(CLAIM_LATENCY_HISTOGRAM_BUCKETS_MS);
  private llmQueueWait = new HistogramStore();
  private llmApi = new HistogramStore();
  private llmCallsPerClaim = new HistogramStore();
  private llmCallsPerRun = new HistogramStore();
  private zeroEvidenceJudge = new CounterStore();
  private retryNoDelta = new CounterStore();
  private timeouts = new CounterStore();
  private cost = new HistogramStore();
  private httpRequests = new CounterStore();
  private httpRequestLatency = new HistogramStore();

  recordRun(status: string): void {
    this.runs.inc({ status });
  }

  recordClaim(status: string, reasonCode: string, claimType: string): void {
    this.claims.inc({ status, reason_code: reasonCode, claim_type: claimType });
  }

  observeClaimLatency(ms: number): void {
    this.claimLatency.observe({}, ms);
    this.claimLatencyHistogram.observe({}, ms);
  }

  observeLlmTiming(queueMs: number, apiMs: number, model: string): void {
    this.llmQueueWait.observe({ model }, queueMs);
    this.llmApi.observe({ model }, apiMs);
  }

  observeLlmCalls(llmCalls: number, claimCount: number): void {
    this.llmCallsPerRun.observe({}, llmCalls);
    if (claimCount > 0) this.llmCallsPerClaim.observe({}, llmCalls / claimCount);
  }

  incZeroEvidenceJudge(): void {
    this.zeroEvidenceJudge.inc({});
  }

  incRetryNoNewEvidence(): void {
    this.retryNoDelta.inc({});
  }

  incTimeout(stage: string): void {
    this.timeouts.inc({ stage });
  }

  observeCost(usd: number): void {
    this.cost.observe({}, usd);
  }

  observeHttpRequest(method: string, route: string, statusCode: number, durationMs: number): void {
    const labels = {
      method: normalizeHttpMethod(method),
      route: normalizeRoute(route),
      status_code: normalizeStatusCode(statusCode),
    };

    this.httpRequests.inc(labels);
    this.httpRequestLatency.observe(labels, durationMs);
  }

  incHttpInFlight(): void {
    httpRequestsInFlight += 1;
  }

  decHttpInFlight(): void {
    if (httpRequestsInFlight > 0) httpRequestsInFlight -= 1;
  }

  private renderRuntimeMetrics(lines: string[]): void {
    const memoryUsage = process.memoryUsage();
    const cpuUsage = process.cpuUsage();

    lines.push('# TYPE qualty_process_uptime_seconds gauge');
    lines.push(`qualty_process_uptime_seconds ${process.uptime()}`);

    lines.push('# TYPE qualty_process_heap_used_bytes gauge');
    lines.push(`qualty_process_heap_used_bytes ${memoryUsage.heapUsed}`);

    lines.push('# TYPE qualty_process_heap_total_bytes gauge');
    lines.push(`qualty_process_heap_total_bytes ${memoryUsage.heapTotal}`);

    lines.push('# TYPE qualty_process_rss_bytes gauge');
    lines.push(`qualty_process_rss_bytes ${memoryUsage.rss}`);

    lines.push('# TYPE qualty_process_external_bytes gauge');
    lines.push(`qualty_process_external_bytes ${memoryUsage.external}`);

    lines.push('# TYPE qualty_process_cpu_user_seconds_total counter');
    lines.push(`qualty_process_cpu_user_seconds_total ${cpuUsage.user / 1_000_000}`);

    lines.push('# TYPE qualty_process_cpu_system_seconds_total counter');
    lines.push(`qualty_process_cpu_system_seconds_total ${cpuUsage.system / 1_000_000}`);

    lines.push('# TYPE qualty_event_loop_lag_ms gauge');
    lines.push(`qualty_event_loop_lag_ms ${eventLoopLagMs}`);

    lines.push('# TYPE qualty_event_loop_lag_max_ms gauge');
    lines.push(`qualty_event_loop_lag_max_ms ${eventLoopLagMaxMs}`);

    lines.push('# TYPE qualty_http_requests_in_flight gauge');
    lines.push(`qualty_http_requests_in_flight ${httpRequestsInFlight}`);
  }

  renderPrometheus(): string {
    const lines: string[] = [];

    lines.push('# TYPE verify_runs_total counter');
    for (const point of this.runs.entries()) {
      lines.push(`verify_runs_total${labelsToPrometheus(point.labels)} ${point.value}`);
    }

    lines.push('# TYPE verify_claims_total counter');
    for (const point of this.claims.entries()) {
      lines.push(`verify_claims_total${labelsToPrometheus(point.labels)} ${point.value}`);
    }

    lines.push('# TYPE verify_claim_latency_ms summary');
    for (const point of this.claimLatency.entries()) {
      lines.push(`verify_claim_latency_ms_sum${labelsToPrometheus(point.labels)} ${point.sum}`);
      lines.push(`verify_claim_latency_ms_count${labelsToPrometheus(point.labels)} ${point.count}`);
    }

    lines.push('# TYPE verify_claim_latency_ms_hist histogram');
    const claimLatencyBuckets = this.claimLatencyHistogram.getBuckets();
    for (const point of this.claimLatencyHistogram.entries()) {
      for (let i = 0; i < claimLatencyBuckets.length; i++) {
        const bucketLabels = labelsToPrometheus({
          ...point.labels,
          le: String(claimLatencyBuckets[i]),
        });
        lines.push(`verify_claim_latency_ms_hist_bucket${bucketLabels} ${point.cumulativeBuckets[i]}`);
      }
      const infBucketLabels = labelsToPrometheus({
        ...point.labels,
        le: '+Inf',
      });
      lines.push(
        `verify_claim_latency_ms_hist_bucket${infBucketLabels} ${point.cumulativeBuckets[claimLatencyBuckets.length]}`,
      );
      lines.push(`verify_claim_latency_ms_hist_sum${labelsToPrometheus(point.labels)} ${point.sum}`);
      lines.push(`verify_claim_latency_ms_hist_count${labelsToPrometheus(point.labels)} ${point.count}`);
    }

    lines.push('# TYPE verify_llm_queue_wait_ms summary');
    for (const point of this.llmQueueWait.entries()) {
      lines.push(`verify_llm_queue_wait_ms_sum${labelsToPrometheus(point.labels)} ${point.sum}`);
      lines.push(`verify_llm_queue_wait_ms_count${labelsToPrometheus(point.labels)} ${point.count}`);
    }

    lines.push('# TYPE verify_llm_api_ms summary');
    for (const point of this.llmApi.entries()) {
      lines.push(`verify_llm_api_ms_sum${labelsToPrometheus(point.labels)} ${point.sum}`);
      lines.push(`verify_llm_api_ms_count${labelsToPrometheus(point.labels)} ${point.count}`);
    }

    lines.push('# TYPE verify_llm_calls_per_claim summary');
    for (const point of this.llmCallsPerClaim.entries()) {
      lines.push(`verify_llm_calls_per_claim_sum${labelsToPrometheus(point.labels)} ${point.sum}`);
      lines.push(`verify_llm_calls_per_claim_count${labelsToPrometheus(point.labels)} ${point.count}`);
    }

    lines.push('# TYPE verify_llm_calls_per_run summary');
    for (const point of this.llmCallsPerRun.entries()) {
      lines.push(`verify_llm_calls_per_run_sum${labelsToPrometheus(point.labels)} ${point.sum}`);
      lines.push(`verify_llm_calls_per_run_count${labelsToPrometheus(point.labels)} ${point.count}`);
    }

    lines.push('# TYPE verify_zero_evidence_judge_total counter');
    for (const point of this.zeroEvidenceJudge.entries()) {
      lines.push(`verify_zero_evidence_judge_total${labelsToPrometheus(point.labels)} ${point.value}`);
    }

    lines.push('# TYPE verify_retry_no_new_evidence_total counter');
    for (const point of this.retryNoDelta.entries()) {
      lines.push(`verify_retry_no_new_evidence_total${labelsToPrometheus(point.labels)} ${point.value}`);
    }

    lines.push('# TYPE verify_timeouts_total counter');
    for (const point of this.timeouts.entries()) {
      lines.push(`verify_timeouts_total${labelsToPrometheus(point.labels)} ${point.value}`);
    }

    lines.push('# TYPE verify_cost_usd summary');
    for (const point of this.cost.entries()) {
      lines.push(`verify_cost_usd_sum${labelsToPrometheus(point.labels)} ${point.sum}`);
      lines.push(`verify_cost_usd_count${labelsToPrometheus(point.labels)} ${point.count}`);
    }

    lines.push('# TYPE qualty_http_requests_total counter');
    for (const point of this.httpRequests.entries()) {
      lines.push(`qualty_http_requests_total${labelsToPrometheus(point.labels)} ${point.value}`);
    }

    lines.push('# TYPE qualty_http_request_duration_ms summary');
    for (const point of this.httpRequestLatency.entries()) {
      lines.push(`qualty_http_request_duration_ms_sum${labelsToPrometheus(point.labels)} ${point.sum}`);
      lines.push(`qualty_http_request_duration_ms_count${labelsToPrometheus(point.labels)} ${point.count}`);
    }

    this.renderRuntimeMetrics(lines);

    return lines.join('\n') + '\n';
  }
}

const metrics = new BrowserAgentMetrics();

export function getBrowserAgentMetrics(): BrowserAgentMetrics {
  return metrics;
}

export async function renderBrowserAgentPrometheusMetrics(): Promise<string> {
  return metrics.renderPrometheus();
}

export function observeHttpRequestMetrics(method: string, route: string, statusCode: number, durationMs: number): void {
  metrics.observeHttpRequest(method, route, statusCode, durationMs);
}

export function incHttpRequestsInFlight(): void {
  metrics.incHttpInFlight();
}

export function decHttpRequestsInFlight(): void {
  metrics.decHttpInFlight();
}

export function logStructured(vlog: VLog, event: Record<string, unknown>): void {
  vlog.log(`[JSON] ${JSON.stringify(event)}`);
}
