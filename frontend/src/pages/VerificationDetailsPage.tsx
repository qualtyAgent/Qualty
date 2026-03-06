import { useParams, useSearch } from "@tanstack/react-router";
import { useCallback, useRef, useState } from "react";

import { SectionPanel } from "../components/SectionPanel";
import { DashboardActivityPanel } from "../features/dashboard/components/DashboardActivityPanel";
import { DashboardSurface } from "../features/dashboard/components/DashboardSurface";
import { DrainerWarning } from "../features/verification/components/DrainerWarning";
import { ExportReportDialog } from "../features/verification/components/ExportReportDialog";
import { JobStatusCard } from "../features/verification/components/JobStatusCard";
import { NoSocialsNotice } from "../features/verification/components/NoSocialsNotice";
import { SprintResultsPanel } from "../features/verification/components/SprintResultsPanel";
import { TokenCard } from "../features/verification/components/TokenCard";
import { TwitterClaims } from "../features/verification/components/TwitterClaims";
import { VerificationForm } from "../features/verification/components/VerificationForm";
import { VerificationResultsPanel } from "../features/verification/components/VerificationResultsPanel";
import { VerificationStatusAlerts } from "../features/verification/components/VerificationStatusAlerts";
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

  // Side-effect hook — syncs all lifecycle state to the Zustand store.
  // Returns nothing; child components read from the store directly.
  useVerificationLifecycle({ address, forceFromUrl: forceFromUrl === true });

  // --- Store fields needed for conditional layout decisions ---
  // Only fields that determine WHICH component to render in each slot.
  // Components that can self-manage (VerificationForm, VerificationStatusAlerts,
  // JobStatusCard, DashboardActivityPanel) read from the store internally.

  const mode = useVerificationStore((s) => s.mode);
  const tokenResult = useVerificationStore((s) => s.tokenResult);
  const domainCheckResult = useVerificationStore((s) => s.domainCheckResult);
  const twitterResult = useVerificationStore((s) => s.twitterResult);
  const verificationResult = useVerificationStore((s) => s.verificationResult);
  const sprintResult = useVerificationStore((s) => s.sprintResult);
  const isExtracting = useVerificationStore((s) => s.isExtracting);
  const isProcessing = useVerificationStore((s) => s.isProcessing);
  const isQueued = useVerificationStore((s) => s.isQueued);
  const isCompleted = useVerificationStore((s) => s.isCompleted);
  const isJobFailed = useVerificationStore((s) => s.isJobFailed);

  // Sprinter mode flags
  const isSprinterMode = mode === "sprinter";
  const showSprintResults = isSprinterMode && isCompleted && sprintResult !== null;

  // Derived locally — only this page needs these (full-scan mode only)
  const showProcessingResultsPlaceholder =
    !isSprinterMode && !verificationResult && (isExtracting || isQueued || isProcessing);
  const showFinalResults = !isSprinterMode && isCompleted && Boolean(verificationResult);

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

  // In sprinter mode, the top-right slot shows sprint results instead of extracted claims
  const topRightPanel = isSprinterMode ? (
    showSprintResults && sprintResult ? (
      <SprintResultsPanel sprint={sprintResult} className="h-full" />
    ) : isExtracting ? (
      <SectionPanel title="Qualty Sprinter" dotColor="purple" hasDivider className="h-full">
        <div className="bg-surface-1 rounded-md border border-white/12 p-3">
          <p className="text-xs text-white/65">Scanning website...</p>
        </div>
      </SectionPanel>
    ) : (
      <SectionPanel title="Qualty Sprinter" dotColor="purple" hasDivider className="h-full">
        <div className="bg-surface-1 rounded-md border border-white/12 p-3">
          <p className="text-xs text-white/65">Select "Qualty Sprinter" and enter a token address to scan.</p>
        </div>
      </SectionPanel>
    )
  ) : twitterResult ? (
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
        inputPanel={<VerificationForm key={address} initialAddress={address} />}
        mainPanel={
          <div className="space-y-4 font-mono">
            <VerificationStatusAlerts />

            {/* Job status card — only in full-scan mode (sprinter has no queue) */}
            {!isSprinterMode && <JobStatusCard />}

            <div className="grid gap-4">
              <div className="grid gap-4 lg:grid-cols-[minmax(0,0.34fr)_minmax(0,0.66fr)] lg:items-stretch lg:gap-5">
                <div className="h-full min-w-0">{topLeftPanel}</div>
                <div className="h-full min-w-0">{topRightPanel}</div>
              </div>

              {/* Bottom row — only in full-scan mode (sprinter results are in the top-right panel) */}
              {!isSprinterMode && (
                <div className="grid gap-4 lg:grid-cols-[minmax(0,0.34fr)_minmax(0,0.66fr)] lg:items-stretch lg:gap-5">
                  <DashboardActivityPanel className="h-full min-w-0" />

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
              )}

              {/* In sprinter mode, show activity panel below the results in a simpler layout */}
              {isSprinterMode && <DashboardActivityPanel className="min-w-0" />}
            </div>
          </div>
        }
      />

      <ExportReportDialog open={isExportOpen} onOpenChange={setIsExportOpen} address={address} />
    </section>
  );
};
