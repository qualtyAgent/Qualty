// ============================================
// logger.ts — VerifyLogger class for detailed debug logs
// ============================================
// Each verification run writes a timestamped log file with full
// agent prompts, tool calls, evidence, and timing information.

// Node.js file system for writing log files
import fs from "fs";
import path from "path";

// Config constants
import { BASE_STEPS, MAX_BONUS, CLAIM_TIMEOUT, TOTAL_TIMEOUT, VERBOSE } from "./config";

// ============================================
// VerifyLogger — detailed debug logs per run
// ============================================
export class VerifyLogger {
  private lines: string[] = [];
  private file: string;
  private startTime: number;

  constructor(url: string) {
    // Create a filename from the hostname and current timestamp
    const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const host = new URL(url.startsWith("http") ? url : "https://" + url).hostname.replace(/\./g, "-");
    // __dirname at runtime = dist/browserAgent/, so go up two levels to repo root, then into backend/logs/
    const logsDir = path.resolve(__dirname, "..", "..", "backend", "logs");
    if (!fs.existsSync(logsDir)) fs.mkdirSync(logsDir, { recursive: true });
    this.file = path.join(logsDir, `verify-v3-${host}-${ts}.log`);
    this.startTime = Date.now();
    this.log(`=== Verification Log (v3 — Multi-Agent Team): ${url} ===`);
    this.log(`Started: ${new Date().toISOString()}`);
    this.log(
      `Budget: ${BASE_STEPS} base + ${MAX_BONUS} bonus steps, ${CLAIM_TIMEOUT / 1000}s/claim, ${TOTAL_TIMEOUT / 1000}s total`,
    );
    this.log("");
  }

  // Log a timestamped line
  log(text: string) {
    const elapsed = ((Date.now() - this.startTime) / 1000).toFixed(1);
    const line = `[${elapsed}s] ${text}`;
    this.lines.push(line);
    if (VERBOSE) console.log(line);
  }

  // Log a section header
  section(title: string) {
    this.lines.push("");
    this.lines.push(`${"=".repeat(60)}`);
    this.lines.push(`  ${title}  (${((Date.now() - this.startTime) / 1000).toFixed(1)}s elapsed)`);
    this.lines.push(`${"=".repeat(60)}`);
    this.lines.push("");
  }

  // Write all buffered lines to the log file
  flush() {
    try {
      fs.writeFileSync(this.file, this.lines.join("\n") + "\n");
      console.log(`[Verify-v3] Full log written to: ${this.file}`);
    } catch (err: any) {
      console.error(`[Verify-v3] Failed to write log: ${err.message}`);
    }
  }
}
