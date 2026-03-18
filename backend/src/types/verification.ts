/**
 * Token address with "verified is sticky across runs" behavior.
 * When returning verdicts for this token, the pipeline and public API
 * check all previous runs — if any historical run returned `verified`
 * for a claim, that verdict is kept instead of the latest run's result.
 */
export const STICKY_VERIFIED_TOKEN_ADDRESS = '7akWM6p1RjNELPkRyypr1wzGrrinqsbqdfNP2Zytpump';

/** All possible verdicts for a single claim after browser verification. */
export const CLAIM_STATUSES = [
  'verified',
  'broken',
  'larp',
  'untestable',
  'site_not_functioning',
  'inconclusive',
] as const;

/** Possible verdicts for a single claim after browser verification. */
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

/** All possible machine-readable reason codes. */
export const CLAIM_REASON_CODES = [
  'REAL_OUTPUT_OBSERVED',
  'NEGATIVE_PROOF',
  'MISSING_PRECONDITION',
  'AUTH_REQUIRED',
  'ACCESS_BLOCKED',
  'RATE_LIMITED',
  'TIME_BUDGET_EXHAUSTED',
  'INSUFFICIENT_EVIDENCE',
  'WALLET_UNAVAILABLE', // Wallet funding failed — claim requires on-chain verification that is currently unavailable
  'SITE_LOAD_STALLED', // SPA framework detected but page never rendered interactive content (stuck on loading spinner)
  // Feature lives on an external platform (Minecraft, Discord, Telegram) the browser agent can't access
  'EXTERNAL_PLATFORM',
  // Feature requires a third-party API key/credential (e.g., Helius, Alchemy) the agent can't provide
  'THIRD_PARTY_CREDENTIALS',
  // Session wallet doesn't have enough SOL to complete the required on-chain operation (mint fee, stake, etc.)
  'WALLET_BUDGET_EXCEEDED',
  // Feature is behind auth gated by an unpassable CAPTCHA (e.g. Cloudflare Turnstile)
  'CAPTCHA_BLOCKED',
  'SYSTEM_ERROR',
] as const;

/** Machine-readable reason code explaining why a claim received its status. */
export type ClaimReasonCode = (typeof CLAIM_REASON_CODES)[number];

/**
 * User-facing drain summary included in the VerificationResult API response.
 * Separate from the internal `DrainReport` in `wallet-types.ts` — same shape, different layer.
 * The internal one drives drain detection logic; this one flows to the frontend.
 * Only exposes starting/ending balance and amount drained (no approved-spend breakdown).
 */
export interface DrainReport {
  /** SOL balance in lamports right after wallet funding */
  startingBalanceLamports: number;
  /** SOL balance in lamports when drain was detected */
  endingBalanceLamports: number;
  /** Unauthorized SOL outflow in lamports */
  amountDrainedLamports: number;
  /** Whether any SPL tokens disappeared from the wallet */
  tokensDrained: boolean;
  /** ISO timestamp of when drain was detected */
  detectedAt: string;
  /** Which tool call preceded the drain detection */
  triggeringTool: string;
}

/** Per-claim verdict from the browser verification agent. */
export interface ClaimVerdict {
  /** The claim text that was verified. */
  claim: string;
  /** Verdict: verified, larp, untestable, etc. */
  status: ClaimStatus;
  /** Concise evidence summary supporting the verdict. */
  evidence?: string;
  /** Machine-readable reason code for metrics/analysis. */
  reasonCode?: ClaimReasonCode;
  /** Confidence score from 0 to 1. */
  confidence?: number;
  /** Explicit missing prerequisites that prevented verification. */
  preconditionsMissing?: string[];
}

/**
 * Aggregate stats from a browser verification run, cached alongside the token.
 * Contains the run-level summary — step count, timing, cost — but not the per-claim verdicts.
 */
export interface VerificationMetadata {
  /** Total investigator steps taken across all claims. */
  stepsUsed: number;
  /** Wall-clock time for the entire verification run in milliseconds. */
  totalTimeMs: number;
  /** Total LLM API cost in dollars. */
  apiCost?: number;
  /** Number of LLM roundtrips. */
  llmCalls?: number;
  /** Stable ID for this verification run (logs, metrics, replay). */
  runId: string;
}

/**
 * Full verification result — run-level metadata + per-claim verdicts.
 * This is the shape returned by the browser agent after verifying all claims.
 */
export interface VerificationResult {
  /** Per-claim verdicts from the browser agent. */
  verdicts: ClaimVerdict[];
  /** Aggregate run stats (step count, timing, cost, run ID). */
  metadata: VerificationMetadata;
  /** Top-level error message if the entire run failed. */
  error?: string;

  /**
   * Whether a funded ephemeral wallet was available for this verification run.
   * When false/undefined, wallet-gated claims (e.g. "connect wallet to see portfolio")
   * could not be verified because wallet infrastructure was not configured or funding failed.
   */
  walletAvailable?: boolean;

  /**
   * Whether the site drained the investigation wallet (drain detection).
   * When true, all claims are automatically set to "larp" with drainer evidence
   * and the frontend can display a prominent "DRAINER" warning.
   */
  isDrainer?: boolean;

  /** Detailed drain report — only present when `isDrainer` is true. */
  drainReport?: DrainReport;
}
