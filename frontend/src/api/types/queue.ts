/** Progress snapshot for a running verification job. */
export interface VerificationJobProgress {
  /** Number of claims that have finished verification so far. */
  completedClaims: number;
  /** Total number of claims in this job. */
  totalClaims: number;
}

/** Summary of a single BullMQ verification job for display. */
export interface QueueJobSummary {
  /** BullMQ job ID. */
  jobId: string;
  /** Solana token mint address. */
  tokenAddress: string;
  /** Token display name from cached metadata. */
  tokenName?: string;
  /** Token ticker symbol. */
  tokenSymbol?: string;
  /** Token logo URL. */
  tokenImage?: string;
  /** X/Twitter display handle, e.g. `"@exampletoken"`. */
  twitterHandle?: string;
  /** Job lifecycle state. */
  status: "waiting" | "active" | "completed" | "failed";
  /** Live progress (null when waiting or completed). */
  progress: VerificationJobProgress | null;
  /** Estimated time remaining in milliseconds. */
  estimatedTimeMs?: number;
  /** 1-based position in the waiting queue (only for waiting jobs). */
  queuePosition?: number;
  /** Number of claims in this verification job. */
  claimCount: number;
  /** Epoch ms when the job was created. */
  createdAt: number;
  /** Epoch ms when the job finished (only for completed/failed). */
  finishedAt?: number;
}

/** Full queue status response from `GET /api/v1/queue`. */
export interface QueueStatusResponse {
  /** Jobs currently being processed by workers. */
  active: QueueJobSummary[];
  /** Top waiting jobs (capped server-side to limit payload size). */
  waiting: QueueJobSummary[];
  /** True total of waiting jobs (may exceed `waiting.length`). */
  waitingCount: number;
  /** Recently finished jobs. */
  completed: QueueJobSummary[];
  /** Estimated wait time in ms for a hypothetical new job added now. */
  estimatedWaitMs: number;
}
