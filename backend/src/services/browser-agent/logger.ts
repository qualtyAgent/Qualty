// ============================================
// logger.ts — runtime logger for verification runs
// ============================================
// Supports:
//   - optional file transcript logging (full per-run log file)
//   - stdout logging when VERIFY_VERBOSE=true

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

// ============================================
// VLog — Common logging interface
// ============================================
// Both VerifyLogger (shared, no claim prefix) and ClaimLogger (per-claim,
// auto-prefixed with [C1]/[C2]/etc.) implement this interface.
// Downstream functions (investigator, agents, orchestrator helpers) accept
// VLog so they work transparently with either logger type.
export interface VLog {
  log(text: string): void;
  human(text: string): void;
  claimLog(claimIndex: number, text: string): void;
  humanClaimLog(claimIndex: number, text: string): void;
  section(title: string, claimIndex?: number): void;
  humanSection(title: string, claimIndex?: number): void;
  flush(): void;
}

function formatElapsed(startTime: number): string {
  return ((Date.now() - startTime) / 1000).toFixed(1);
}

export class VerifyLogger implements VLog {
  private startTime: number;
  private transcriptPath: string | null = null;

  constructor(url: string, runId?: string) {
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

  getTranscriptPath(): string | null {
    return this.transcriptPath;
  }

  private safeHost(url: string): string {
    try {
      return new URL(url).hostname.replace(/[^a-zA-Z0-9.-]/g, '_') || 'unknown-host';
    } catch {
      return 'unknown-host';
    }
  }

  private writeTranscript(line: string): void {
    if (!this.transcriptPath) return;
    try {
      fs.appendFileSync(this.transcriptPath, `${line}\n`, 'utf-8');
    } catch {
      // Best-effort logging: never fail verification because transcript write failed.
    }
  }

  // Log a timestamped line
  log(text: string): void {
    const elapsed = formatElapsed(this.startTime);
    const line = `[${elapsed}s] ${text}`;
    this.writeTranscript(line);
    if (VERBOSE) {
      console.log(line);
    }
  }

  // Kept for compatibility with existing callsites.
  human(text: string): void {
    this.log(text);
  }

  claimLog(claimIndex: number, text: string): void {
    const elapsed = formatElapsed(this.startTime);
    const line = `[${elapsed}s] [C${claimIndex + 1}] ${text}`;
    this.writeTranscript(line);
    if (VERBOSE) {
      console.log(line);
    }
  }

  humanClaimLog(claimIndex: number, text: string): void {
    this.claimLog(claimIndex, text);
  }

  // Log a section header, optionally prefixed with a claim index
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

  // File writes are append-only and synchronous, so no flush work is required.
  flush(): void {
    return;
  }
}

// ============================================
// ClaimLogger — Per-claim logger with automatic [CN] prefix
// ============================================
// Wraps a shared VerifyLogger and automatically adds the claim index prefix
// to all log() and section() calls. Used during parallel claim execution so
// interleaved logs from different claims are distinguishable.
//
// Usage:
//   const cvlog = new ClaimLogger(vlog, 0);  // Claim 1 (0-based index)
//   cvlog.log('Navigating...');              // → [12.3s] [C1] Navigating...
//   cvlog.section('INVESTIGATOR');           // → [C1] INVESTIGATOR section header
export class ClaimLogger implements VLog {
  constructor(
    private parent: VerifyLogger,
    private idx: number,
  ) {}

  // Log with automatic [CN] prefix — delegates to parent.claimLog()
  log(text: string): void {
    this.parent.claimLog(this.idx, text);
  }

  human(text: string): void {
    this.parent.humanClaimLog(this.idx, text);
  }

  // Claim-indexed log — delegates to parent (allows explicit index override)
  claimLog(claimIndex: number, text: string): void {
    this.parent.claimLog(claimIndex, text);
  }

  humanClaimLog(claimIndex: number, text: string): void {
    this.parent.humanClaimLog(claimIndex, text);
  }

  // Section header with automatic claim prefix — always uses this logger's index
  section(title: string, claimIndex?: number): void {
    void claimIndex;
    this.parent.section(title, this.idx);
  }

  humanSection(title: string, claimIndex?: number): void {
    void claimIndex;
    this.parent.humanSection(title, this.idx);
  }

  // Flush — delegates to parent (only the parent owns the file handle)
  flush(): void {
    this.parent.flush();
  }
}

// ============================================
// logStructured — Emit a JSON-formatted log line via the run logger
// ============================================
// Used by the orchestrator to emit machine-readable events (e.g. run_end)
// that can be parsed by log aggregators alongside human-readable logs.
//
// @example
//   logStructured(vlog, { runId: 'abc', stage: 'run_end', totalMs: 12345 });
//   // → [12.3s] [JSON] {"runId":"abc","stage":"run_end","totalMs":12345}
export const logStructured = (vlog: VLog, event: Record<string, unknown>): void => {
  vlog.log(`[JSON] ${JSON.stringify(event)}`);
};
