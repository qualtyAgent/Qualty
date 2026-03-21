/**
 * Pure derived-state logic for QuickScanPage.
 *
 * Extracted so alert building, activity updates, form state, and
 * completion logic can be tested without React rendering or JSX.
 */
import type { SprintResult } from "../api/types/sprinter";
import type { StatusAlert } from "../features/verification/components/StatusAlerts";
import type { VerificationPhase } from "../features/verification/types";

// ====================================================================
// SSE hit lock — detects when the SSE completed with a Valkey lock error
// (i.e. another scan is already running), meaning we need to poll.
// ====================================================================

/**
 * True when the SSE mutation completed but hit the Valkey lock
 * (error present, no check results). Tells the page to poll for the
 * in-progress remote scan.
 */
export const deriveSseHitLock = (phase: VerificationPhase, sprintResult: SprintResult | null): boolean =>
  phase === "completed" && sprintResult?.error !== undefined && !sprintResult.checks.length;

// ====================================================================
// Completion check
// ====================================================================

/**
 * True when the quick scan has a usable result to display.
 * False during active scanning (local or remote) and when the SSE hit a lock.
 */
export const deriveQuickScanCompletion = ({
  effectiveResult,
  sseHitLock,
  isRemotelyScanning,
  sprintPhase,
}: {
  effectiveResult: SprintResult | null;
  sseHitLock: boolean;
  isRemotelyScanning: boolean;
  sprintPhase: VerificationPhase;
}): boolean =>
  effectiveResult !== null &&
  !sseHitLock &&
  !isRemotelyScanning &&
  (sprintPhase === "completed" || sprintPhase === "idle");

// ====================================================================
// Form state — button label, disabled, scanning flag
// ====================================================================

/** Derived form state for the TokenAddressForm. */
export interface QuickScanFormState {
  isScanning: boolean;
  formButtonLabel: string;
}

/** Computes the form button state from the current lifecycle phase. */
export const deriveQuickScanFormState = (
  isExtracting: boolean,
  isRemotelyScanning: boolean,
  isCompleted: boolean,
): QuickScanFormState => {
  const isScanning = isExtracting || isRemotelyScanning;
  return {
    isScanning,
    formButtonLabel: isScanning ? "Scanning..." : isCompleted ? "Already Scanned" : "Scan Token",
  };
};

// ====================================================================
// Alerts
// ====================================================================

/** Builds the status alert descriptors from the quick scan lifecycle state. */
export const buildQuickScanAlerts = (
  isExtracting: boolean,
  isRemotelyScanning: boolean,
  sprintError: string | null,
): StatusAlert[] => {
  const alerts: StatusAlert[] = [];

  if (isExtracting || isRemotelyScanning) {
    alerts.push({
      variant: "purple",
      iconType: "spinner",
      title: "Crawling web",
      description: isRemotelyScanning
        ? "A scan is already running for this token. Results will appear automatically."
        : "Fetching token metadata and scanning the website for contract address and social links.",
    });
  }

  if (sprintError) {
    alerts.push({
      variant: "error",
      title: "Verification failed",
      description: sprintError,
    });
  }

  return alerts;
};

// ====================================================================
// Activity updates — log lines for DashboardActivityPanel
// ====================================================================

/** Builds the activity log entries from sprint lifecycle state. */
export const buildQuickScanActivityUpdates = ({
  sprintLogs,
  isRemotelyScanning,
  isCompleted,
  sprintError,
}: {
  sprintLogs: string[];
  isRemotelyScanning: boolean;
  isCompleted: boolean;
  sprintError: string | null;
}): string[] => {
  // SSE logs — trim, drop empties, deduplicate consecutive identical lines
  const updates = sprintLogs.map((line) => line.trim()).filter((line, i, arr) => line && line !== arr[i - 1]);

  // Remote scan with no SSE logs → show a placeholder status message
  if (isRemotelyScanning && updates.length === 0) updates.push("Scan in progress");

  if (isCompleted) updates.push("Scan complete");
  if (sprintError) updates.push("Scan failed");

  return updates;
};
