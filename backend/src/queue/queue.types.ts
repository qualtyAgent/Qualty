import { ExtractedClaim } from '../types/claim';

/** BullMQ queue name for browser verification jobs. */
export const VERIFICATION_QUEUE = 'verification';

// ====================================================================
// BullMQ job types for the verification queue.
// These are serialized into Redis (Valkey), so keep them plain JSON-safe objects.
// ====================================================================

/** Data stored in each BullMQ verification job. */
export interface VerificationJobData {
  /** DB id of the verification run row. */
  verificationId: number;
  /** Solana token contract address. */
  tokenAddress: string;
  /** Website URL to verify claims against. */
  websiteUrl: string;
  /** Claims to verify (copied at enqueue time so the job is self-contained). */
  claims: ExtractedClaim[];
  /** When true, sends a Discord webhook notification on completion. Set by monitor-triggered jobs. */
  notifyDiscord?: boolean;
}

/**
 * Result of enqueuing a verification job.
 * `created` is false when an active/waiting job for the same token
 * already existed (deduplication) — callers should skip creating
 * a new verification row in that case.
 */
export interface EnqueueResult {
  jobId: string;
  created: boolean;
}

/** Progress payload sent via `job.updateProgress()` during verification. */
export interface VerificationJobProgress {
  /** Number of claims verified so far. */
  completedClaims: number;
  /** Total claims in the job. */
  totalClaims: number;
}

// ====================================================================
// Queue API response types — returned by the queue REST endpoints.
// ====================================================================

/** Summary of a single queue job, returned by both the list and detail endpoints. */
export interface QueueJobSummary {
  jobId: string;
  tokenAddress: string;
  tokenName?: string;
  tokenSymbol?: string;
  tokenImage?: string;
  twitterHandle?: string;
  status: 'waiting' | 'active' | 'completed' | 'failed';
  progress: VerificationJobProgress | null;
  /** Estimated remaining time in milliseconds. */
  estimatedTimeMs?: number;
  /** 1-based position in the waiting queue (only for waiting jobs). */
  queuePosition?: number;
  claimCount: number;
  /** Job creation time as epoch milliseconds. */
  createdAt: number;
  /** Job completion time as epoch milliseconds (only for completed/failed jobs). */
  finishedAt?: number;
}

/** Response from `GET /api/v1/queue` — all jobs grouped by status. */
export interface QueueStatusResponse {
  active: QueueJobSummary[];
  /** Top waiting jobs (capped to avoid large payloads). */
  waiting: QueueJobSummary[];
  /** Total number of waiting jobs (may exceed `waiting.length`). */
  waitingCount: number;
  completed: QueueJobSummary[];
  /** Estimated total wait time for a new job added now, in milliseconds. */
  estimatedWaitMs: number;
}
