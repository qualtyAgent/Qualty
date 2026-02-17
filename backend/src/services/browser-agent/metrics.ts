// ============================================
// metrics.ts — In-memory Prometheus-compatible metrics + JSON log helper
// ============================================

import { VLog } from './logger';

type LabelMap = Record<string, string>;

interface MetricPoint {
  labels: LabelMap;
  value: number;
}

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

class BrowserAgentMetrics {
  private runs = new CounterStore();
  private claims = new CounterStore();
  private claimLatency = new HistogramStore();
  private llmQueueWait = new HistogramStore();
  private llmApi = new HistogramStore();
  private zeroEvidenceJudge = new CounterStore();
  private retryNoDelta = new CounterStore();
  private timeouts = new CounterStore();
  private cost = new HistogramStore();

  recordRun(status: string): void {
    this.runs.inc({ status });
  }

  recordClaim(status: string, reasonCode: string, claimType: string): void {
    this.claims.inc({ status, reason_code: reasonCode, claim_type: claimType });
  }

  observeClaimLatency(ms: number): void {
    this.claimLatency.observe({}, ms);
  }

  observeLlmTiming(queueMs: number, apiMs: number, model: string): void {
    this.llmQueueWait.observe({ model }, queueMs);
    this.llmApi.observe({ model }, apiMs);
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

    return lines.join('\n') + '\n';
  }
}

const metrics = new BrowserAgentMetrics();

export function getBrowserAgentMetrics(): BrowserAgentMetrics {
  return metrics;
}

export function renderBrowserAgentPrometheusMetrics(): string {
  return metrics.renderPrometheus();
}

export function logStructured(vlog: VLog, event: Record<string, unknown>): void {
  vlog.log(`[JSON] ${JSON.stringify(event)}`);
}
