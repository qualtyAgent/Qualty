import { ExtractedClaim } from '../../types/claim';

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
}

/** Progress payload sent via `job.updateProgress()` during verification. */
export interface VerificationJobProgress {
  /** Number of claims verified so far. */
  completedClaims: number;
  /** Total claims in the job. */
  totalClaims: number;
  /** Text of the last completed claim (for display). */
  lastCompletedClaim?: string;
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
  waiting: QueueJobSummary[];
  completed: QueueJobSummary[];
  /** Estimated total wait time for a new job added now, in milliseconds. */
  estimatedWaitMs: number;
}
