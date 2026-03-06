import { create } from "zustand";

import type {
  DomainCheckResult,
  QueueJobSummary,
  SprintResult,
  Token,
  TwitterAnalysis,
  VerificationResult,
  VerificationStatusResponse,
} from "../../api/types";
import type { ScanMode, VerificationPhase } from "./types";

// ====================================================================
// Verification store — Zustand-powered global state for the
// verification lifecycle. Components subscribe to individual slices
// via selectors, so only the fields they care about trigger re-renders.
//
// The store is populated by `useVerificationLifecycle` which calls
// `sync()` inside a `useLayoutEffect` to batch-update all values
// before the browser paints.
// ====================================================================

/** All state fields + the `sync` action used by the lifecycle hook. */
export interface VerificationState {
  // --- Scan mode ---

  /** Whether the user selected Full Scan or Quick Check (Sprinter). */
  mode: ScanMode;

  // --- Merged data (SSE result takes priority over status endpoint) ---

  /** Token metadata from DexScreener / pump.fun. */
  tokenResult: Token | undefined;
  /** Classification of the token's website domain. */
  domainCheckResult: DomainCheckResult | null;
  /** Twitter claim extraction result from SocialData + Claude. */
  twitterResult: TwitterAnalysis | null;
  /** Browser agent verification result (verdicts + metadata). */
  verificationResult: VerificationResult | null;

  // --- Sprinter-specific data ---

  /** Full result from a Sprinter scan (null when not in sprinter mode or not yet completed). */
  sprintResult: SprintResult | null;

  // --- Raw lifecycle hook outputs ---

  /** Whether the initial status check is loading. */
  statusLoading: boolean;
  /** Response from `GET /verifications/:address/status`. */
  statusData: VerificationStatusResponse | undefined;
  /** Current pipeline phase (idle → extracting → queued → completed). */
  phase: VerificationPhase;
  /** Error message from the SSE extraction stream. */
  sseError: string | null;
  /** Live log lines streamed from the SSE extraction pipeline. */
  logs: string[];
  /** BullMQ job ID for the queued verification (stage 3). */
  jobId: string | null;
  /** Job status from polling `GET /queue/jobs/:jobId`. */
  jobData: QueueJobSummary | undefined;

  // --- Computed display flags ---

  /** True when another client is extracting claims (`statusData.status === "processing"`). */
  isProcessing: boolean;
  /** True during SSE extraction (stages 1+2). */
  isExtracting: boolean;
  /** True when stage 3 is queued or waiting. */
  isQueued: boolean;
  /** True when all stages finished and results are available. */
  isCompleted: boolean;
  /** True when the BullMQ job permanently failed (all retries exhausted). */
  isJobFailed: boolean;
  /** True when another client is extracting and this client didn't start it. */
  showRemoteProcessingNotice: boolean;
  /** Phase to show in the verification form (simplified to idle/queued/completed). */
  formPhase: VerificationPhase;

  // --- Actions ---

  /** Navigate to a different token or force-reverify the current one. Set by the lifecycle hook. */
  handleVerify: (nextAddress: string, nextForce: boolean) => void;

  /**
   * Batch-update all store fields at once. Called by `useVerificationLifecycle`
   * inside a `useLayoutEffect` so children see fresh data before paint.
   */
  sync: (state: Partial<Omit<VerificationState, "sync" | "reset">>) => void;

  /** Reset all fields to defaults. Called when the token address changes to prevent stale data. */
  reset: () => void;
}

/** Safe defaults — used at store creation and on `reset()`. */
const INITIAL_STATE: Omit<VerificationState, "sync" | "reset"> = {
  mode: "full",

  tokenResult: undefined,
  domainCheckResult: null,
  twitterResult: null,
  verificationResult: null,

  sprintResult: null,

  statusLoading: false,
  statusData: undefined,
  phase: "idle",
  sseError: null,
  logs: [],
  jobId: null,
  jobData: undefined,

  isProcessing: false,
  isExtracting: false,
  isQueued: false,
  isCompleted: false,
  isJobFailed: false,
  showRemoteProcessingNotice: false,
  formPhase: "idle",

  // No-op until the lifecycle hook writes a real function via sync()
  handleVerify: () => {},
};

/**
 * Global Zustand store for the verification page lifecycle.
 *
 * Components read individual fields via selectors to avoid unnecessary
 * re-renders (unlike React Context, which re-renders every consumer
 * when any value changes).
 *
 * @example
 * ```tsx
 * const phase = useVerificationStore(s => s.phase);
 * const logs = useVerificationStore(s => s.logs);
 * ```
 */
export const useVerificationStore = create<VerificationState>((set) => ({
  ...INITIAL_STATE,

  sync: (partial) => set(partial),

  reset: () => set((state) => ({ ...INITIAL_STATE, mode: state.mode })),
}));
