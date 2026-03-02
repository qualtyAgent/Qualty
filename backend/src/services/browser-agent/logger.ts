/**
 * Runtime logger for verification runs.
 *
 * Supports optional file transcript logging (full per-run `.log` file)
 * and stdout logging when `VERIFY_VERBOSE=true`.
 */

import fs from 'fs';
import path from 'path';

import {
  BASE_STEPS,
  CLAIM_TIMEOUT,
  MAX_BONUS,
  TOTAL_TIMEOUT,
  VERBOSE,
  VERIFY_SESSION_LOG_DIR,
  VERIFY_SESSION_LOGS,
} from './config';

/**
 * Common logging interface implemented by both `VerifyLogger` (shared, no
 * claim prefix) and `ClaimLogger` (per-claim, auto-prefixed with [C1]/[C2]).
 *
 * Downstream functions (investigator, agents, orchestrator helpers) accept
 * `VLog` so they work transparently with either logger type.
 */
export interface VLog {
  /** Write a timestamped line to the transcript and stdout (if verbose). */
  log(text: string): void;

  /** Alias for `log()` — kept for compatibility with existing callsites. */
  human(text: string): void;

  /** Write a timestamped line prefixed with `[CN]` for a specific claim. */
  claimLog(claimIndex: number, text: string): void;

  /** Alias for `claimLog()` — kept for compatibility with existing callsites. */
  humanClaimLog(claimIndex: number, text: string): void;

  /** Write a decorated section header, optionally prefixed with a claim index. */
  section(title: string, claimIndex?: number): void;

  /** Alias for `section()` — kept for compatibility with existing callsites. */
  humanSection(title: string, claimIndex?: number): void;

  /**
   * Emit a JSON-formatted log line for machine-readable events.
   *
   * Used by the orchestrator to emit structured events (e.g. `run_end`) that
   * log aggregators can parse alongside human-readable lines.
   *
   * @example
   *   vlog.logStructured({ runId: 'abc', stage: 'run_end', totalMs: 12345 });
   *   // → [12.3s] [JSON] {"runId":"abc","stage":"run_end","totalMs":12345}
   */
  logStructured(event: Record<string, unknown>): void;

  /** Flush any buffered output. No-op for synchronous file writers. */
  flush(): void;
}

/** Format milliseconds elapsed since `startTime` as a decimal string like `"12.3"`. */
const formatElapsed = (startTime: number): string => {
  return ((Date.now() - startTime) / 1000).toFixed(1);
};

/**
 * Shared run-level logger. Writes timestamped lines to an optional `.log`
 * transcript file and to stdout when `VERIFY_VERBOSE=true`.
 *
 * One `VerifyLogger` is created per verification run. Individual claims get
 * a `ClaimLogger` wrapper that auto-prefixes lines with `[CN]`.
 */
export class VerifyLogger implements VLog {
  private startTime: number;
  private transcriptPath: string | null = null;

  /**
   * BullMQ job ID, threaded from the queue processor for log correlation.
   * When set, every log line is prefixed with `[job:<id>]` so concurrent
   * jobs are distinguishable in stdout and Loki. Null for inline (non-queued)
   * verification runs.
   */
  private jobId: string | null;

  constructor(url: string, runId?: string, jobId?: string) {
    this.jobId = jobId ?? null;
    this.startTime = Date.now();
    const startedIso = new Date().toISOString();
    const budgetLine =
      `Budget: ${BASE_STEPS} base + ${MAX_BONUS} bonus steps, ` +
      `${CLAIM_TIMEOUT / 1000}s/claim, ${TOTAL_TIMEOUT / 1000}s total`;

    if (VERIFY_SESSION_LOGS) {
      try {
        const host = this.safeHost(url);
        const ts = startedIso.replace(/[:.]/g, '-');
        const rid = runId ?? 'run';
        fs.mkdirSync(VERIFY_SESSION_LOG_DIR, { recursive: true });
        this.transcriptPath = path.join(VERIFY_SESSION_LOG_DIR, `${ts}_${rid}_${host}.log`);
        fs.writeFileSync(this.transcriptPath, '', 'utf-8');
      } catch {
        this.transcriptPath = null;
      }
    }

    this.log(`=== Verification Log (v3 — Multi-Agent Team): ${url} ===`);
    this.log(`Started: ${startedIso}`);
    this.log(budgetLine);
    if (this.transcriptPath) this.log(`Transcript file: ${this.transcriptPath}`);
    this.log('');
  }

  /** Return the file path of the transcript log, or `null` if file logging is disabled. */
  getTranscriptPath(): string | null {
    return this.transcriptPath;
  }

  /** Extract hostname from a URL, replacing unsafe characters with underscores. */
  private safeHost(url: string): string {
    try {
      return new URL(url).hostname.replace(/[^a-zA-Z0-9.-]/g, '_') || 'unknown-host';
    } catch {
      return 'unknown-host';
    }
  }

  /** Append a line to the transcript file. Best-effort — never throws. */
  private writeTranscript(line: string): void {
    if (!this.transcriptPath) return;
    try {
      fs.appendFileSync(this.transcriptPath, `${line}\n`, 'utf-8');
    } catch {
      // Best-effort logging: never fail verification because transcript write failed.
    }
  }

  log(text: string): void {
    const elapsed = formatElapsed(this.startTime);
    // Include [job:<id>] prefix when running inside a queue job so concurrent
    // jobs are distinguishable in stdout and Loki queries.
    const jobTag = this.jobId ? ` [job:${this.jobId}]` : '';
    const line = `[${elapsed}s]${jobTag} ${text}`;
    this.writeTranscript(line);
    if (VERBOSE) {
      console.log(line);
    }
  }

  human(text: string): void {
    this.log(text);
  }

  claimLog(claimIndex: number, text: string): void {
    const elapsed = formatElapsed(this.startTime);
    const jobTag = this.jobId ? ` [job:${this.jobId}]` : '';
    const line = `[${elapsed}s]${jobTag} [C${claimIndex + 1}] ${text}`;
    this.writeTranscript(line);
    if (VERBOSE) {
      console.log(line);
    }
  }

  humanClaimLog(claimIndex: number, text: string): void {
    this.claimLog(claimIndex, text);
  }

  section(title: string, claimIndex?: number): void {
    const prefix = claimIndex !== undefined ? `[C${claimIndex + 1}] ` : '';
    const elapsed = formatElapsed(this.startTime);
    this.writeTranscript('');
    this.writeTranscript(`${'='.repeat(60)}`);
    this.writeTranscript(`  ${prefix}${title}  (${elapsed}s elapsed)`);
    this.writeTranscript(`${'='.repeat(60)}`);
    this.writeTranscript('');

    if (!VERBOSE) return;
    console.log('');
    console.log(`${'='.repeat(60)}`);
    console.log(`  ${prefix}${title}  (${elapsed}s elapsed)`);
    console.log(`${'='.repeat(60)}`);
    console.log('');
  }

  humanSection(title: string, claimIndex?: number): void {
    this.section(title, claimIndex);
  }

  logStructured(event: Record<string, unknown>): void {
    // Automatically inject jobId into every structured event so Loki queries
    // like `| json | jobId="<uuid>"` can correlate all events for a single job.
    const enriched = this.jobId ? { ...event, jobId: this.jobId } : event;
    this.log(`[JSON] ${JSON.stringify(enriched)}`);
  }

  /** No-op — file writes are append-only and synchronous. */
  flush(): void {
    return;
  }
}

/**
 * Per-claim logger that wraps a shared `VerifyLogger` and automatically
 * prefixes all lines with `[CN]`. Used during parallel claim execution so
 * interleaved logs from different claims are distinguishable.
 *
 * @example
 *   const cvlog = new ClaimLogger(vlog, 0);  // Claim 1 (0-based index)
 *   cvlog.log('Navigating...');              // → [12.3s] [C1] Navigating...
 *   cvlog.section('INVESTIGATOR');           // → [C1] INVESTIGATOR section header
 */
export class ClaimLogger implements VLog {
  constructor(
    private parent: VerifyLogger,
    private idx: number,
  ) {}

  /** Delegates to `parent.claimLog()` with this logger's claim index. */
  log(text: string): void {
    this.parent.claimLog(this.idx, text);
  }

  human(text: string): void {
    this.parent.humanClaimLog(this.idx, text);
  }

  /** Allows explicit index override — delegates directly to the parent. */
  claimLog(claimIndex: number, text: string): void {
    this.parent.claimLog(claimIndex, text);
  }

  humanClaimLog(claimIndex: number, text: string): void {
    this.parent.humanClaimLog(claimIndex, text);
  }

  /** Always uses this logger's claim index, ignoring the `claimIndex` parameter. */
  section(title: string, claimIndex?: number): void {
    void claimIndex;
    this.parent.section(title, this.idx);
  }

  humanSection(title: string, claimIndex?: number): void {
    void claimIndex;
    this.parent.humanSection(title, this.idx);
  }

  logStructured(event: Record<string, unknown>): void {
    this.parent.logStructured(event);
  }

  /** Delegates to parent — only the parent owns the file handle. */
  flush(): void {
    this.parent.flush();
  }
}
