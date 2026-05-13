import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useCallback, useMemo, useRef, useState } from "react";

import { SectionPanel } from "../components/SectionPanel";
import { DashboardActivityPanel } from "../features/dashboard/components/DashboardActivityPanel";
import { DashboardSurface } from "../features/dashboard/components/DashboardSurface";
import { DrainerWarning } from "../features/verification/components/DrainerWarning";
import { ExportReportDialog } from "../features/verification/components/ExportReportDialog";
import { JobStatusCard } from "../features/verification/components/JobStatusCard";
import { NoSocialsNotice } from "../features/verification/components/NoSocialsNotice";
import { ScanModeToggle } from "../features/verification/components/ScanModeToggle";
import { StatusAlerts } from "../features/verification/components/StatusAlerts";
import { TokenAddressForm } from "../features/verification/components/TokenAddressForm";
import { TokenCard } from "../features/verification/components/TokenCard";
import { TwitterClaims } from "../features/verification/components/TwitterClaims";
import { VerificationResultsPanel } from "../features/verification/components/VerificationResultsPanel";
import { useVerificationLifecycle } from "../features/verification/hooks/useVerificationLifecycle";
import { useVerificationStore } from "../features/verification/store";
import { getReportImageUrl } from "../features/verification/utils/reportImage";
import {
  buildVerificationActivityUpdates,
  buildVerificationAlerts,
  deriveVerificationFormState,
  deriveVerificationPanelFlags,
} from "./verificationDetailsPage.utils";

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
  const isNoClaims = useVerificationStore((s) => s.isNoClaims);
  const isServiceError = useVerificationStore((s) => s.isServiceError);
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

  // --- Derived state (pure functions from verificationDetailsPage.utils.ts) ---
  const { showProcessingResultsPlaceholder, showFinalResults } = deriveVerificationPanelFlags({
    verificationResult,
    isExtracting,
    isQueued,
    isProcessing,
    isCompleted,
  });
  const { formDisabled, formButtonLabel } = deriveVerificationFormState({
    isExtracting,
    isQueued,
    isProcessing,
    isCompleted,
  });

  const alerts = useMemo(
    () =>
      buildVerificationAlerts({
        statusLoading,
        statusData,
        showRemoteProcessingNotice,
        isExtracting,
        isNoClaims,
        isServiceError,
        twitterResult,
        sseError,
      }),
    [
      statusLoading,
      statusData,
      showRemoteProcessingNotice,
      isExtracting,
      isNoClaims,
      isServiceError,
      twitterResult,
      sseError,
    ],
  );

  // --- Build activity log updates for DashboardActivityPanel ---
  const { activityUpdates, isActivityLive } = useMemo(
    () => buildVerificationActivityUpdates({ phase, logs, statusData, jobData, sseError }),
    [phase, logs, statusData, jobData, sseError],
  );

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
  /* v8 ignore start -- @preserve browser-only image preload, no business logic */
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
  /* v8 ignore stop -- @preserve */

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

                    {!showProcessingResultsPlaceholder &&
                      !isJobFailed &&
                      !showFinalResults &&
                      !isNoClaims &&
                      !isServiceError && (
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
