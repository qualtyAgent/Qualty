// ============================================
// logger.ts — VerifyLogger class for detailed debug logs
// ============================================
// Each verification run writes a timestamped log file with full
// agent prompts, tool calls, evidence, and timing information.

import fs from 'fs';
import path from 'path';

import { BASE_STEPS, CLAIM_TIMEOUT, MAX_BONUS, TOTAL_TIMEOUT, VERBOSE } from './config';

// ============================================
// VLog — Common logging interface
// ============================================
// Both VerifyLogger (shared, no claim prefix) and ClaimLogger (per-claim,
// auto-prefixed with [C1]/[C2]/etc.) implement this interface.
// Downstream functions (investigator, agents, orchestrator helpers) accept
// VLog so they work transparently with either logger type.
export interface VLog {
  log(text: string): void;
  claimLog(claimIndex: number, text: string): void;
  section(title: string, claimIndex?: number): void;
  flush(): void;
}

// ============================================
// VerifyLogger — detailed debug logs per run
// ============================================
export class VerifyLogger implements VLog {
  private lines: string[] = [];
  private file: string;
  private startTime: number;

  constructor(url: string) {
    // Create a filename from the hostname and current timestamp
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const host = new URL(url.startsWith('http') ? url : 'https://' + url).hostname.replace(/\./g, '-');
    const logsCandidates = [path.resolve(process.cwd(), 'logs'), path.resolve(process.cwd(), 'backend', 'logs')];
    const logsDir = logsCandidates.find((candidate) => fs.existsSync(candidate)) ?? logsCandidates[0];
    if (!fs.existsSync(logsDir)) fs.mkdirSync(logsDir, { recursive: true });
    this.file = path.join(logsDir, `verify-v3-${host}-${ts}.log`);
    this.startTime = Date.now();
    this.log(`=== Verification Log (v3 — Multi-Agent Team): ${url} ===`);
    this.log(`Started: ${new Date().toISOString()}`);
    this.log(`\
Budget: ${BASE_STEPS} base + ${MAX_BONUS} bonus steps, ${CLAIM_TIMEOUT / 1000}s/claim, ${TOTAL_TIMEOUT / 1000}s total`);
    this.log('');
  }

  // Log a timestamped line
  log(text: string): void {
    const elapsed = ((Date.now() - this.startTime) / 1000).toFixed(1);
    const line = `[${elapsed}s] ${text}`;
    this.lines.push(line);
    if (VERBOSE) console.log(line);
  }

  // Log a timestamped line prefixed with claim index [C1], [C2], etc.
  // Used during parallel claim execution so interleaved logs show which
  // claim produced each line. claimIndex is 0-based — display is 1-based.
  // JS is single-threaded, so Array.push is safe for concurrent async writers.
  claimLog(claimIndex: number, text: string): void {
    const elapsed = ((Date.now() - this.startTime) / 1000).toFixed(1);
    const line = `[${elapsed}s] [C${claimIndex + 1}] ${text}`;
    this.lines.push(line);
    if (VERBOSE) console.log(line);
  }

  // Log a section header, optionally prefixed with a claim index
  section(title: string, claimIndex?: number): void {
    const prefix = claimIndex !== undefined ? `[C${claimIndex + 1}] ` : '';
    this.lines.push('');
    this.lines.push(`${'='.repeat(60)}`);
    this.lines.push(`  ${prefix}${title}  (${((Date.now() - this.startTime) / 1000).toFixed(1)}s elapsed)`);
    this.lines.push(`${'='.repeat(60)}`);
    this.lines.push('');
  }

  // Write all buffered lines to the log file
  flush(): void {
    try {
      fs.writeFileSync(this.file, this.lines.join('\n') + '\n');
      console.log(`[Verify-v3] Full log written to: ${this.file}`);
    } catch (err: any) {
      console.error(`[Verify-v3] Failed to write log: ${err.message}`);
    }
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

  // Claim-indexed log — delegates to parent (allows explicit index override)
  claimLog(claimIndex: number, text: string): void {
    this.parent.claimLog(claimIndex, text);
  }

  // Section header with automatic claim prefix — always uses this logger's index
  section(title: string, _claimIndex?: number): void {
    this.parent.section(title, this.idx);
  }

  // Flush — delegates to parent (only the parent owns the file handle)
  flush(): void {
    this.parent.flush();
  }
}
