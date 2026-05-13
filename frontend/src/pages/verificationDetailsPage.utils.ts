/**
 * Pure derived-state logic for VerificationDetailsPage.
 *
 * Extracted so alert building, activity updates, panel flags, and
 * form state can be tested without React rendering or JSX.
 */
import type { QueueJobSummary } from "../api/types/queue";
import type { TwitterAnalysis } from "../api/types/twitter";
import type { VerificationResult } from "../api/types/verification";
import type { VerificationStatusResponse } from "../api/types/verification-pipeline";
import type { StatusAlert } from "../features/verification/components/StatusAlerts";
import type { VerificationPhase } from "../features/verification/types";

// ====================================================================
// Form state
// ====================================================================

/** Derived form state for the TokenAddressForm. */
export interface VerificationFormState {
  formDisabled: boolean;
  formButtonLabel: string;
}

/** Computes the form button state from the current lifecycle phase. */
export const deriveVerificationFormState = ({
  isExtracting,
  isQueued,
  isProcessing,
  isCompleted,
}: {
  isExtracting: boolean;
  isQueued: boolean;
  isProcessing: boolean;
  isCompleted: boolean;
}): VerificationFormState => {
  const isVerifying = isExtracting || isQueued;
  return {
    formDisabled: isVerifying || isProcessing,
    formButtonLabel: isVerifying ? "Verifying..." : isCompleted ? "Already Verified" : "Verify Token",
  };
};

// ====================================================================
// Panel visibility flags
// ====================================================================

/** Which verification result panel variant to show. */
export interface VerificationPanelFlags {
  showProcessingResultsPlaceholder: boolean;
  showFinalResults: boolean;
}

/** Decides which result panel variant is visible based on lifecycle state. */
export const deriveVerificationPanelFlags = ({
  verificationResult,
  isExtracting,
  isQueued,
  isProcessing,
  isCompleted,
}: {
  verificationResult: VerificationResult | null;
  isExtracting: boolean;
  isQueued: boolean;
  isProcessing: boolean;
  isCompleted: boolean;
}): VerificationPanelFlags => ({
  showProcessingResultsPlaceholder: !verificationResult && (isExtracting || isQueued || isProcessing),
  showFinalResults: isCompleted && Boolean(verificationResult),
});

// ====================================================================
// Alerts
// ====================================================================

/** Builds the status alert descriptors from the verification lifecycle state. */
export const buildVerificationAlerts = ({
  statusLoading,
  statusData,
  showRemoteProcessingNotice,
  isExtracting,
  isNoClaims,
  isServiceError,
  twitterResult,
  sseError,
}: {
  statusLoading: boolean;
  statusData: VerificationStatusResponse | null | undefined;
  showRemoteProcessingNotice: boolean;
  isExtracting: boolean;
  isNoClaims: boolean;
  isServiceError: boolean;
  twitterResult: TwitterAnalysis | null;
  sseError: string | null;
}): StatusAlert[] => {
  const alerts: StatusAlert[] = [];

  // Service-error short-circuits all other alerts - when an upstream is down
  // we don't want to also show "no claims" or processing banners on top of it.
  if (isServiceError) {
    alerts.push({
      variant: "error",
      title: "Qualty is experiencing issues",
      description: "Our developers have been notified. Please try again in a few minutes.",
    });
    return alerts;
  }

  // Loading alert only when there's no data yet (first load)
  if (statusLoading && !statusData) {
    alerts.push({
      variant: "neutral",
      iconType: "spinner",
      title: "Checking existing verification state",
      description: "Looking up cached metadata, claims, and queue status for this token.",
    });
  }

  if (showRemoteProcessingNotice) {
    alerts.push({
      variant: "neutral",
      iconType: "clock",
      title: "Claim extraction in progress",
      description: "Another request is currently extracting claims for this token. This page updates automatically.",
    });
  }

  if (isExtracting) {
    alerts.push({
      variant: "purple",
      iconType: "spinner",
      title: "Extracting token claims",
      description: "Gathering token metadata and social claims before verification is queued.",
    });
  }

  if (isNoClaims) {
    const description = twitterResult
      ? `No verifiable claims were found in @${twitterResult.profile.handle}'s posts.`
      : "No X account linked — claim extraction skipped.";
    alerts.push({ variant: "neutral", title: "No claims to verify", description });
  }

  if (sseError) {
    alerts.push({
      variant: "error",
      title: "Verification failed",
      description: sseError,
    });
  }

  return alerts;
};

// ====================================================================
// Activity updates
// ====================================================================

/** Activity panel output — the log entries plus whether the panel is "live". */
export interface VerificationActivityState {
  activityUpdates: string[];
  isActivityLive: boolean;
}

/** Builds the activity log entries from the verification lifecycle state. */
export const buildVerificationActivityUpdates = ({
  phase,
  logs,
  statusData,
  jobData,
  sseError,
}: {
  phase: VerificationPhase;
  logs: string[];
  statusData: VerificationStatusResponse | null | undefined;
  jobData: QueueJobSummary | null | undefined;
  sseError: string | null;
}): VerificationActivityState => {
  const verificationStatus = statusData?.status;
  const jobStatus = jobData?.status ?? null;

  // Derived flags — slightly different from store flags because they combine
  // phase + status + job state for the activity panel's perspective
  const panelExtracting = phase === "extracting" || verificationStatus === "processing";
  const panelQueued = phase === "queued" || verificationStatus === "queued" || jobStatus === "waiting";
  const panelRunning = jobStatus === "active";
  const panelCompleted = verificationStatus === "completed" || jobStatus === "completed";

  // SSE logs — trim, drop empties, deduplicate consecutive identical lines
  const updates = logs.map((line) => line.trim()).filter((line, i, arr) => line && line !== arr[i - 1]);

  // Whether this page load ran SSE extraction or a job is in progress
  const hasActiveWork = logs.length > 0 || panelQueued || panelRunning;

  if (hasActiveWork) {
    if (panelQueued) updates.push("Queued for verification");
    if (panelRunning) updates.push("Verification in progress");
    if (panelCompleted) updates.push("Verification complete");
  } else if (panelCompleted) {
    // No SSE logs and no active job — data was loaded from the database
    updates.push("Loading verification data");
    updates.push("Verification data loaded");
  }

  if (sseError) updates.push("Verification failed");

  return {
    activityUpdates: updates,
    isActivityLive: panelExtracting || panelQueued || panelRunning,
  };
};
