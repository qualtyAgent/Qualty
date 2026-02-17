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
  human(text: string): void;
  claimLog(claimIndex: number, text: string): void;
  humanClaimLog(claimIndex: number, text: string): void;
  section(title: string, claimIndex?: number): void;
  humanSection(title: string, claimIndex?: number): void;
  flush(): void;
}

// ============================================
// VerifyLogger — detailed debug logs per run
// ============================================
export class VerifyLogger implements VLog {
  private lines: string[] = [];
  private humanLines: string[] = [];
  private humanClaimLines: Map<number, string[]> = new Map();
  private file: string;
  private humanFile: string;
  private logsDir: string;
  private hostSlug: string;
  private tsSlug: string;
  private websiteUrl: string;
  private startedIso: string;
  private budgetLine: string;
  private startTime: number;

  constructor(url: string) {
    // Create a filename from the hostname and current timestamp
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const host = new URL(url.startsWith('http') ? url : 'https://' + url).hostname.replace(/\./g, '-');
    const logsCandidates = [path.resolve(process.cwd(), 'logs'), path.resolve(process.cwd(), 'backend', 'logs')];
    const logsDir = logsCandidates.find((candidate) => fs.existsSync(candidate)) ?? logsCandidates[0];
    if (!fs.existsSync(logsDir)) fs.mkdirSync(logsDir, { recursive: true });
    this.logsDir = logsDir;
    this.hostSlug = host;
    this.tsSlug = ts;
    this.websiteUrl = url;
    this.startedIso = new Date().toISOString();
    this.budgetLine =
      `Budget: ${BASE_STEPS} base + ${MAX_BONUS} bonus steps, ` +
      `${CLAIM_TIMEOUT / 1000}s/claim, ${TOTAL_TIMEOUT / 1000}s total`;
    this.file = path.join(logsDir, `verify-v3-${host}-${ts}.log`);
    this.humanFile = path.join(logsDir, `verify-v3-human-${host}-${ts}.md`);
    this.startTime = Date.now();
    this.log(`=== Verification Log (v3 — Multi-Agent Team): ${url} ===`);
    this.log(`Started: ${this.startedIso}`);
    this.log(this.budgetLine);
    this.log('');

    this.humanLines.push(`# Verification Transcript (Human Readable)`);
    this.humanLines.push('');
    this.humanLines.push(`Website: ${url}`);
    this.humanLines.push(`Started: ${this.startedIso}`);
    this.humanLines.push(this.budgetLine);
    this.humanLines.push('');
    this.humanLines.push(
      `Note: this file is chronological and interleaves C1/C2/C3 during parallel execution. ` +
        `Use per-claim files (verify-v3-human-cN-...) for isolated claim transcripts.`,
    );
    this.humanLines.push('');
  }

  private ensureClaimHumanBuffer(claimIndex: number): string[] {
    const existing = this.humanClaimLines.get(claimIndex);
    if (existing) return existing;
    const lines: string[] = [];
    lines.push(`# Claim C${claimIndex + 1} Transcript`);
    lines.push('');
    lines.push(`Website: ${this.websiteUrl}`);
    lines.push(`Started: ${this.startedIso}`);
    lines.push(this.budgetLine);
    lines.push('');
    this.humanClaimLines.set(claimIndex, lines);
    return lines;
  }

  // Log a timestamped line
  log(text: string): void {
    const elapsed = ((Date.now() - this.startTime) / 1000).toFixed(1);
    const line = `[${elapsed}s] ${text}`;
    this.lines.push(line);
    if (VERBOSE) console.log(line);
  }

  // Human transcript line (same timestamp, cleaner file).
  human(text: string): void {
    const elapsed = ((Date.now() - this.startTime) / 1000).toFixed(1);
    this.humanLines.push(`[${elapsed}s] ${text}`);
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

  // Human transcript line with claim prefix.
  humanClaimLog(claimIndex: number, text: string): void {
    const elapsed = ((Date.now() - this.startTime) / 1000).toFixed(1);
    this.humanLines.push(`[${elapsed}s] [C${claimIndex + 1}] ${text}`);
    const claimLines = this.ensureClaimHumanBuffer(claimIndex);
    claimLines.push(`[${elapsed}s] ${text}`);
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

  // Human-readable section header (markdown style).
  humanSection(title: string, claimIndex?: number): void {
    const elapsed = ((Date.now() - this.startTime) / 1000).toFixed(1);
    const prefix = claimIndex !== undefined ? `C${claimIndex + 1} ` : '';
    this.humanLines.push('');
    this.humanLines.push(`## ${prefix}${title} (${elapsed}s)`);
    this.humanLines.push('');
    if (claimIndex !== undefined) {
      const claimLines = this.ensureClaimHumanBuffer(claimIndex);
      claimLines.push('');
      claimLines.push(`## ${title} (${elapsed}s)`);
      claimLines.push('');
    }
  }

  // Write all buffered lines to the log file
  flush(): void {
    try {
      fs.writeFileSync(this.file, this.lines.join('\n') + '\n');
      fs.writeFileSync(this.humanFile, this.humanLines.join('\n') + '\n');
      console.log(`[Verify-v3] Full log written to: ${this.file}`);
      console.log(`[Verify-v3] Human transcript written to: ${this.humanFile}`);
      const claimIndexes = [...this.humanClaimLines.keys()].sort((a, b) => a - b);
      for (const claimIndex of claimIndexes) {
        const claimFile = path.join(
          this.logsDir,
          `verify-v3-human-c${claimIndex + 1}-${this.hostSlug}-${this.tsSlug}.md`,
        );
        const claimLines = this.humanClaimLines.get(claimIndex) ?? [];
        fs.writeFileSync(claimFile, claimLines.join('\n') + '\n');
        console.log(`[Verify-v3] Human claim transcript (C${claimIndex + 1}) written to: ${claimFile}`);
      }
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
