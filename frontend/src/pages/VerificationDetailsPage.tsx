import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { Clock3, Loader2 } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";

import { SectionPanel } from "../components/SectionPanel";
import { DashboardActivityPanel } from "../features/dashboard/components/DashboardActivityPanel";
import { DashboardSurface } from "../features/dashboard/components/DashboardSurface";
import { DrainerWarning } from "../features/verification/components/DrainerWarning";
import { ExportReportDialog } from "../features/verification/components/ExportReportDialog";
import { JobStatusCard } from "../features/verification/components/JobStatusCard";
import { NoSocialsNotice } from "../features/verification/components/NoSocialsNotice";
import { ScanModeToggle } from "../features/verification/components/ScanModeToggle";
import type { StatusAlert } from "../features/verification/components/StatusAlerts";
import { StatusAlerts } from "../features/verification/components/StatusAlerts";
import { TokenAddressForm } from "../features/verification/components/TokenAddressForm";
import { TokenCard } from "../features/verification/components/TokenCard";
import { TwitterClaims } from "../features/verification/components/TwitterClaims";
import { VerificationResultsPanel } from "../features/verification/components/VerificationResultsPanel";
import { useVerificationLifecycle } from "../features/verification/hooks/useVerificationLifecycle";
import { useVerificationStore } from "../features/verification/store";
import { getReportImageUrl } from "../features/verification/utils/reportImage";

/**
 * Full verification lifecycle page for a single token.
 *
 * Mounted at `/dashboard/:address`. The lifecycle hook syncs all state
 * to the Zustand store — most child components read directly from it.
 * This page only reads the few store fields it needs for conditional
 * layout decisions (which panel variant to render).
 */
export const VerificationDetailsPage: React.FC = () => {
  const { address } = useParams({ from: "/dashboard/$address" });
  const { force: forceFromUrl } = useSearch({ from: "/dashboard/$address" });
  const navigate = useNavigate();

  // Lifecycle hook — syncs all state to the Zustand store.
  // Returns handleVerify directly (not via store) to avoid re-render loops.
  const { handleVerify } = useVerificationLifecycle({ address, forceFromUrl: forceFromUrl === true });

  // --- Store fields needed for layout + alerts ---
  const tokenResult = useVerificationStore((s) => s.tokenResult);
  const domainCheckResult = useVerificationStore((s) => s.domainCheckResult);
  const twitterResult = useVerificationStore((s) => s.twitterResult);
  const verificationResult = useVerificationStore((s) => s.verificationResult);
  const isExtracting = useVerificationStore((s) => s.isExtracting);
  const isProcessing = useVerificationStore((s) => s.isProcessing);
  const isQueued = useVerificationStore((s) => s.isQueued);
  const isCompleted = useVerificationStore((s) => s.isCompleted);
  const isJobFailed = useVerificationStore((s) => s.isJobFailed);
  const statusLoading = useVerificationStore((s) => s.statusLoading);
  const statusData = useVerificationStore((s) => s.statusData);
  const showRemoteProcessingNotice = useVerificationStore((s) => s.showRemoteProcessingNotice);
  const sseError = useVerificationStore((s) => s.sseError);
  const phase = useVerificationStore((s) => s.phase);
  const logs = useVerificationStore((s) => s.logs);
  const jobData = useVerificationStore((s) => s.jobData);

  const showProcessingResultsPlaceholder = !verificationResult && (isExtracting || isQueued || isProcessing);
  const showFinalResults = isCompleted && Boolean(verificationResult);

  // --- Form button state (derived from lifecycle phase) ---
  // Include isProcessing so the button stays disabled when the status poll
  // reports "another extraction in progress" (e.g. after navigating away and back).
  const isVerifying = isExtracting || isQueued;
  const formDisabled = isVerifying || isProcessing;
  const formButtonLabel = isVerifying ? "Verifying Token" : isCompleted ? "Already Verified" : "Verify Token";

  // --- Build alerts for the pure StatusAlerts component ---
  const alerts = useMemo<StatusAlert[]>(() => {
    const result: StatusAlert[] = [];

    if (statusLoading && !statusData) {
      result.push({
        variant: "neutral",
        icon: <Loader2 className="animate-spin text-white/70" />,
        title: "Checking existing verification state",
        description: "Looking up cached metadata, claims, and queue status for this token.",
      });
    }

    if (showRemoteProcessingNotice) {
      result.push({
        variant: "neutral",
        icon: <Clock3 className="text-white/70" />,
        title: "Claim extraction in progress",
        description: "Another request is currently extracting claims for this token. This page updates automatically.",
      });
    }

    if (isExtracting) {
      result.push({
        variant: "purple",
        icon: <Loader2 className="animate-spin text-purple-300" />,
        title: "Extracting token claims",
        description: "Gathering token metadata and social claims before verification is queued.",
      });
    }

    if (sseError) {
      result.push({
        variant: "error",
        title: "Verification failed",
        description: sseError,
      });
    }

    return result;
  }, [statusLoading, statusData, showRemoteProcessingNotice, isExtracting, sseError]);

  // --- Build activity log updates for DashboardActivityPanel ---
  const { activityUpdates, isActivityLive } = useMemo(() => {
    const verificationStatus = statusData?.status;
    const jobStatus = jobData?.status ?? null;

    // Derived flags specific to the activity panel — slightly different from
    // the store flags because they combine phase + status + job state.
    const panelExtracting = phase === "extracting" || verificationStatus === "processing";
    const panelQueued = phase === "queued" || verificationStatus === "queued" || jobStatus === "waiting";
    const panelRunning = jobStatus === "active";
    const panelCompleted = verificationStatus === "completed" || jobStatus === "completed";

    const updates: string[] = [];

    // SSE logs from the extraction pipeline — deduplicate consecutive identical lines
    for (const line of logs) {
      const trimmed = line.trim();
      if (trimmed && updates[updates.length - 1] !== trimmed) updates.push(trimmed);
    }

    // Whether this page load ran SSE extraction (logs exist) or a job is in progress.
    // Used to decide between showing job progress vs. "loaded from DB" messages.
    const hasActiveWork = logs.length > 0 || panelQueued || panelRunning;

    // Stage 3 (browser verification) runs as a BullMQ job after the SSE stream ends,
    // so its status comes from polling — not SSE.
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
  }, [phase, logs, statusData, jobData, sseError]);

  // --- Mode toggle: navigate to the sprinter route ---
  const handleModeChange = useCallback(() => {
    void navigate({
      to: "/dashboard/quick-scan/$address",
      params: { address },
      search: { force: false },
    });
  }, [navigate, address]);

  // --- Export dialog: preload image, then open ---
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isExportLoading, setIsExportLoading] = useState(false);
  const exportLoadingRef = useRef(false);

  /** Preload the report image so the dialog opens with the image already cached. */
  const handleExport = useCallback(() => {
    if (exportLoadingRef.current) return;
    exportLoadingRef.current = true;
    setIsExportLoading(true);

    const img = new Image();
    img.onload = () => {
      exportLoadingRef.current = false;
      setIsExportLoading(false);
      setIsExportOpen(true);
    };
    img.onerror = () => {
      exportLoadingRef.current = false;
      setIsExportLoading(false);
    };
    img.src = getReportImageUrl(address);
  }, [address]);

  // --- Conditional top panels ---

  const topLeftPanel = tokenResult ? (
    <TokenCard token={tokenResult} domainCheck={domainCheckResult} className="h-full" />
  ) : (
    <SectionPanel title="Token Overview" className="h-full">
      <div className="bg-surface-1 rounded-md border border-white/12 p-3">
        <p className="text-xs text-white/65">Token metadata will appear shortly.</p>
      </div>
    </SectionPanel>
  );

  const topRightPanel = twitterResult ? (
    <TwitterClaims twitter={twitterResult} className="h-full" />
  ) : tokenResult && !isExtracting && !isProcessing ? (
    <NoSocialsNotice hasTwitter={Boolean(tokenResult.twitter)} className="mt-0 h-full" />
  ) : (
    <SectionPanel title="1. Extracted Claims" dotColor="purple" hasDivider className="h-full">
      <div className="bg-surface-1 rounded-md border border-white/12 p-3">
        <p className="text-xs text-white/65">Claims are being prepared.</p>
      </div>
    </SectionPanel>
  );

  return (
    <section className="flex min-h-screen flex-col">
      <DashboardSurface
        inputPanel={
          <div className="space-y-3">
            <ScanModeToggle currentMode="full" onModeChange={handleModeChange} />
            <TokenAddressForm
              key={address}
              initialAddress={address}
              onSubmit={handleVerify}
              disabled={formDisabled}
              completed={isCompleted}
              buttonLabel={formButtonLabel}
              actionLabel="Verify Token"
            />
          </div>
        }
        mainPanel={
          <div className="space-y-4 font-mono">
            <StatusAlerts alerts={alerts} />
            <JobStatusCard />

            <div className="grid gap-4">
              <div className="grid gap-4 lg:grid-cols-[minmax(0,0.34fr)_minmax(0,0.66fr)] lg:items-stretch lg:gap-5">
                <div className="h-full min-w-0">{topLeftPanel}</div>
                <div className="h-full min-w-0">{topRightPanel}</div>
              </div>

              <div className="grid gap-4 lg:grid-cols-[minmax(0,0.34fr)_minmax(0,0.66fr)] lg:items-stretch lg:gap-5">
                <DashboardActivityPanel updates={activityUpdates} isLive={isActivityLive} className="h-full min-w-0" />

                <div className="h-full min-w-0">
                  <div className="flex h-full min-w-0 flex-col gap-3">
                    {verificationResult?.isDrainer && verificationResult.drainReport && (
                      <DrainerWarning drainReport={verificationResult.drainReport} />
                    )}

                    {showProcessingResultsPlaceholder && (
                      <SectionPanel title="2. Verification Results" dotColor="purple" hasDivider className="h-full">
                        <p className="mb-3 text-xs text-white/45">
                          Verification is in progress. Live execution moved to queue workers.
                        </p>
                        <div className="bg-surface-1 rounded-md border border-white/12 p-3">
                          <p className="text-xs text-white/65">No verification report yet.</p>
                          <p className="mt-1 text-xs text-white/42">
                            Results will populate here automatically after queue processing completes.
                          </p>
                        </div>
                      </SectionPanel>
                    )}

                    {isJobFailed && !showFinalResults && (
                      <SectionPanel title="2. Verification Results" hasDivider className="h-full">
                        <div className="rounded-md border border-amber-500/25 bg-amber-500/6 p-3">
                          <p className="text-xs text-amber-200/80">
                            Verification could not be completed. Please try again.
                          </p>
                        </div>
                      </SectionPanel>
                    )}

                    {!showProcessingResultsPlaceholder && !isJobFailed && !showFinalResults && (
                      <SectionPanel title="2. Verification Results" hasDivider className="h-full">
                        <div className="bg-surface-1 rounded-md border border-white/12 p-3">
                          <p className="text-xs text-white/65">No verification report yet.</p>
                        </div>
                      </SectionPanel>
                    )}

                    {showFinalResults && verificationResult && (
                      <VerificationResultsPanel
                        verification={verificationResult}
                        className="h-full"
                        onExport={handleExport}
                        isExportLoading={isExportLoading}
                      />
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        }
      />

      <ExportReportDialog open={isExportOpen} onOpenChange={setIsExportOpen} address={address} />
    </section>
  );
};
