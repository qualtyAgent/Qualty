import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Clock3, Loader2 } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";

import { queryKeys } from "../api/queryKeys";
import type { VerificationStatusResponse } from "../api/types";
import { Alert, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { API_BASE_URL } from "../constants/api";
import { DashboardActivityPanel } from "../features/dashboard/components/DashboardActivityPanel";
import { ClaimVerification } from "../features/verification/components/ClaimVerification";
import { DashboardQueueSection } from "../features/dashboard/components/DashboardQueueSection";
import { DashboardResultsPlaceholder } from "../features/dashboard/components/DashboardResultsPlaceholder";
import { DashboardSurface } from "../features/dashboard/components/DashboardSurface";
import { DrainerWarning } from "../features/verification/components/DrainerWarning";
import { JobStatusCard } from "../features/verification/components/JobStatusCard";
import { NoSocialsNotice } from "../features/verification/components/NoSocialsNotice";
import { TokenCard } from "../features/verification/components/TokenCard";
import { TwitterClaims } from "../features/verification/components/TwitterClaims";
import { VerificationForm } from "../features/verification/components/VerificationForm";
import { useExtractAndEnqueue } from "../features/verification/hooks/useExtractAndEnqueue";
import { useJobStatus } from "../features/verification/hooks/useJobStatus";
import { useVerificationStatus } from "../features/verification/hooks/useVerificationStatus";
import type { VerificationPhase } from "../features/verification/types";

/**
 * Full verification lifecycle page for a single token.
 *
 * Mounted at `/dashboard/:address`. On load, checks the status endpoint:
 * - `not_found` → starts SSE extraction, streams logs, then polls job
 * - `processing` → shows notice that extraction is running elsewhere
 * - `queued` → shows token/claims + job progress card
 * - `completed` → shows full results with claim verdicts
 */
export const VerificationDetailsPage: React.FC = () => {
  const { address } = useParams({ from: "/dashboard/$address" });
  const navigate = useNavigate();

  // --- Export state ---
  // The report image is generated server-side at a stable URL. The frontend
  // just opens a preview dialog pointing to that URL — no client-side generation.
  const [isExportPreviewOpen, setIsExportPreviewOpen] = useState(false);
  const [isCopyingExport, setIsCopyingExport] = useState(false);
  const [didCopyExport, setDidCopyExport] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  /** True while the report image is being preloaded before the dialog opens. */
  const [isExportLoading, setIsExportLoading] = useState(false);
  const copyResetTimeoutRef = useRef<number | null>(null);

  /** Backend URL that generates the PNG report card on demand. */
  const reportImageUrl = `${API_BASE_URL}/verifications/${address}/report-image`;

  /** Safe filename for the download link, derived from the token symbol. */
  const reportFilename = `qualty-report-${(address ?? "token").slice(0, 12).toLowerCase()}.png`;

  // Read force flag from the query string (?force=true), set by the dashboard index page
  // when the "Force Reverify" checkbox is checked. Consumed once into a ref so React
  // re-renders from the URL clearing don't re-trigger extraction. The URL is immediately
  // cleaned up via a replace navigation to prevent re-triggers on page refresh.
  const { force: forceFromUrl } = useSearch({ from: "/dashboard/$address" });
  const forceConsumed = useRef<boolean | null>(null);
  if (forceConsumed.current === null) {
    forceConsumed.current = forceFromUrl === true;
  }

  const queryClient = useQueryClient();

  // Track whether we've already triggered SSE to avoid double-firing
  const hasTriggeredSse = useRef(false);

  // --- Hooks ---

  // 1. Poll the status endpoint to determine what to show
  const { data: statusData, isLoading: statusLoading } = useVerificationStatus(address);

  // 2. SSE extraction hook — triggered when status is not_found
  const {
    extractAndEnqueue,
    reset: resetExtractionState,
    phase,
    loading: extractionLoading,
    result: sseResult,
    error: sseError,
    logs,
  } = useExtractAndEnqueue();

  // 3. Job polling — activated when we have a jobId (from SSE result or status endpoint)
  const jobId = sseResult?.jobId ?? statusData?.jobId ?? null;
  const { data: jobData } = useJobStatus(jobId);

  // --- Effects ---

  // Clear ?force=true from the URL so a page refresh won't re-trigger extraction.
  // Runs once on mount — by the time the user could refresh, the URL is already clean.
  useEffect(() => {
    if (forceConsumed.current) {
      void navigate({ to: "/dashboard/$address", params: { address }, search: { force: false }, replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally run once on mount
  }, []);

  // Route/input change must clear previous SSE state so old reports/logs
  // never bleed into the next token verification.
  useEffect(() => {
    hasTriggeredSse.current = false;
    resetExtractionState();
  }, [address, resetExtractionState]);

  // Clean up the copy-feedback timeout on unmount
  useEffect(() => {
    return () => {
      if (copyResetTimeoutRef.current !== null) {
        window.clearTimeout(copyResetTimeoutRef.current);
      }
    };
  }, []);

  // Kick off SSE extraction when there's nothing cached, or when force re-verify is requested.
  // `not_found` = no data exists yet; `forceConsumed` = user navigated here with "Force Reverify" checked.
  useEffect(() => {
    const shouldTrigger =
      statusData?.status === "not_found" || (forceConsumed.current && statusData?.status !== undefined);
    if (shouldTrigger && !hasTriggeredSse.current) {
      hasTriggeredSse.current = true;
      extractAndEnqueue(address, forceConsumed.current ?? false);
    }
  }, [statusData?.status, address, extractAndEnqueue]);

  // When SSE returns a jobId, the status query cache may still hold a stale
  // "completed" from the previous run (its polling stopped at "completed").
  // Overwrite it to "queued" so isCompleted flips to false and
  // refetchInterval restarts polling for the new run.
  useEffect(() => {
    if (!sseResult?.jobId) return;

    queryClient.setQueryData<VerificationStatusResponse>(queryKeys.verificationStatus(address), (old) => ({
      ...old,
      status: "queued",
      jobId: sseResult.jobId,
    }));
  }, [sseResult?.jobId, address, queryClient]);

  // --- Derived state ---

  // Merge data from status endpoint and SSE result (SSE takes priority when present)
  const tokenResult = sseResult?.tokenResult ?? statusData?.tokenResult;
  const domainCheckResult = sseResult?.domainCheckResult ?? statusData?.domainCheckResult ?? null;
  const twitterResult = sseResult?.twitterResult ?? statusData?.twitterResult ?? null;
  const cacheStatus = sseResult?.cacheStatus ?? statusData?.cacheStatus;
  const verificationResult =
    statusData?.status === "completed"
      ? (statusData.verificationResult ?? null)
      : (sseResult?.verificationResult ?? null);

  // Overall page state flags
  const isProcessing = statusData?.status === "processing";
  const isExtracting = phase === "extracting";
  const isQueued = phase === "queued" || statusData?.status === "queued";
  const isCompleted = statusData?.status === "completed" || (phase === "completed" && verificationResult !== null);
  const isJobDone = jobData?.status === "completed" || jobData?.status === "failed";
  const showRemoteProcessingNotice = isProcessing && !hasTriggeredSse.current;
  const shouldShowPlaceholder = !tokenResult && !sseError && !isExtracting;
  const formPhase: VerificationPhase =
    isCompleted || isJobDone || Boolean(sseError)
      ? "completed"
      : isExtracting || isQueued || isProcessing
        ? "queued"
        : "idle";

  /** Navigate to a (possibly different) token's dashboard page, or force-reverify the current one in-place. */
  const handleVerify = (nextAddress: string, nextForce: boolean): void => {
    const trimmed = nextAddress.trim();
    if (!trimmed) return;

    // Same token → handle in-place to avoid navigation edge cases where the
    // component doesn't re-mount so the ref-based force consumption won't re-fire.
    if (trimmed === address) {
      // Without force there's nothing to do — the page already shows results for this address.
      if (!nextForce) return;

      // Force re-verify: reset SSE state and kick off a fresh extraction directly.
      hasTriggeredSse.current = true;
      resetExtractionState();
      extractAndEnqueue(trimmed, true);
      return;
    }

    // Different token → navigate, passing force in the query string.
    void navigate({
      to: "/dashboard/$address",
      params: { address: trimmed },
      search: { force: nextForce },
    });
  };

  const showProcessingResultsPlaceholder = !verificationResult && (isExtracting || isQueued || isProcessing);
  const showFinalResults = (isCompleted || isJobDone) && Boolean(verificationResult);
  const canExportReport = Boolean(showFinalResults && verificationResult);

  // --- Export handlers ---

  const resetCopyState = (): void => {
    setDidCopyExport(false);
    setIsCopyingExport(false);
    if (copyResetTimeoutRef.current !== null) {
      window.clearTimeout(copyResetTimeoutRef.current);
      copyResetTimeoutRef.current = null;
    }
  };

  /**
   * Preload the report image, then open the preview dialog once it's ready.
   * The Export button shows a loading spinner while the image generates/downloads.
   */
  const handleExport = (): void => {
    if (isExportLoading) return;

    resetCopyState();
    setIsExportLoading(true);

    // Preload via an off-screen Image element — triggers the browser cache
    // so the <img> inside the dialog renders instantly when it opens.
    const img = new Image();
    img.onload = () => {
      setIsExportLoading(false);
      setIsExportPreviewOpen(true);
    };
    img.onerror = () => {
      setIsExportLoading(false);
    };
    img.src = reportImageUrl;
  };

  /** Fetch the report PNG from the backend and write it to the clipboard. */
  const handleCopyPreview = async (): Promise<void> => {
    if (isCopyingExport) return;

    if (!navigator.clipboard || typeof ClipboardItem === "undefined") return;

    try {
      setIsCopyingExport(true);
      setDidCopyExport(false);
      const response = await fetch(reportImageUrl);
      const blob = await response.blob();
      const mimeType = blob.type?.startsWith("image/") ? blob.type : "image/png";
      await navigator.clipboard.write([new ClipboardItem({ [mimeType]: blob })]);
      setDidCopyExport(true);

      if (copyResetTimeoutRef.current !== null) {
        window.clearTimeout(copyResetTimeoutRef.current);
      }
      copyResetTimeoutRef.current = window.setTimeout(() => {
        setDidCopyExport(false);
        copyResetTimeoutRef.current = null;
      }, 2000);
    } catch {
      // Silently fail — the button state resets on its own
    } finally {
      setIsCopyingExport(false);
    }
  };

  /**
   * Trigger a browser download of the report PNG.
   *
   * Cross-origin URLs ignore the `download` attribute — the browser navigates
   * to the image instead of saving it. To work around this, we fetch the image
   * as a blob, create a same-origin blob URL, and trigger the download from that.
   */
  const handleDownloadPreview = async (): Promise<void> => {
    if (isDownloading) return;

    try {
      setIsDownloading(true);
      const response = await fetch(reportImageUrl);
      const blob = await response.blob();

      // Create a same-origin blob URL so the `download` attribute is respected
      const blobUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = blobUrl;
      anchor.download = reportFilename;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);

      // Free the blob memory after a short delay (browser needs time to start the download)
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    } catch {
      // Silently fail — nothing meaningful to show the user
    } finally {
      setIsDownloading(false);
    }
  };

  const topLeftPanel = tokenResult ? (
    <TokenCard token={tokenResult} domainCheck={domainCheckResult} className="h-full" />
  ) : (
    <section className="h-full rounded-lg border border-white/12 bg-[#111111] p-4">
      <div className="mb-2.5 flex items-center gap-2">
        <span className="h-2 w-2 rounded-full bg-white/25" />
        <h3 className="text-xs tracking-[0.14em] text-white/64 uppercase">Token Overview</h3>
      </div>
      <div className="rounded-md border border-white/12 bg-[#111111] p-3">
        <p className="text-xs text-white/65">Token metadata will appear shortly.</p>
      </div>
    </section>
  );

  const topRightPanel = twitterResult ? (
    <TwitterClaims twitter={twitterResult} className="h-full" />
  ) : tokenResult && !isExtracting && !isProcessing ? (
    <NoSocialsNotice hasTwitter={Boolean(tokenResult.twitter)} className="mt-0 h-full" />
  ) : (
    <section className="h-full rounded-lg border border-white/12 bg-[#111111] p-4">
      <div className="mb-2.5 flex items-center gap-2.5">
        <span className="h-2.5 w-2.5 rounded-full bg-purple-400" />
        <h3 className="text-xs tracking-[0.14em] text-white/64 uppercase">1. Extracted Claims</h3>
      </div>
      <div className="mb-3 border-t border-white/10" />
      <div className="rounded-md border border-white/12 bg-[#111111] p-3">
        <p className="text-xs text-white/65">Claims are being prepared.</p>
      </div>
    </section>
  );

  return (
    <section className="flex min-h-screen flex-col">
      <DashboardSurface
        title="Agent Dashboard"
        subtitle=""
        inputPanel={
          <VerificationForm
            key={address}
            phase={formPhase}
            loading={extractionLoading}
            onVerify={handleVerify}
            initialAddress={address}
          />
        }
        mainPanel={
          <div className="space-y-4 font-mono">
            {(statusLoading && !statusData) || showRemoteProcessingNotice || isExtracting || sseError ? (
              <div className="space-y-2.5 font-mono">
                {/* Compact status updates replace full debug logs in production dashboard view. */}
                {statusLoading && !statusData && (
                  <Alert className="rounded-md border-white/15 bg-[#111111]">
                    <Loader2 className="animate-spin text-white/70" />
                    <AlertTitle className="text-sm text-white/90">Checking existing verification state</AlertTitle>
                    <AlertDescription className="text-xs text-white/55">
                      Looking up cached metadata, claims, and queue status for this token.
                    </AlertDescription>
                  </Alert>
                )}

                {showRemoteProcessingNotice && (
                  <Alert className="rounded-md border-white/15 bg-[#111111]">
                    <Clock3 className="text-white/70" />
                    <AlertTitle className="text-sm text-white/90">Claim extraction in progress</AlertTitle>
                    <AlertDescription className="text-xs text-white/55">
                      Another request is currently extracting claims for this token. This page updates automatically.
                    </AlertDescription>
                  </Alert>
                )}

                {isExtracting && (
                  <Alert className="rounded-md border-purple-500/30 bg-purple-500/6">
                    <Loader2 className="animate-spin text-purple-300" />
                    <AlertTitle className="text-sm text-purple-200">Extracting token claims</AlertTitle>
                    <AlertDescription className="text-xs text-purple-200/80">
                      Gathering token metadata and social claims before verification is queued.
                    </AlertDescription>
                  </Alert>
                )}

                {sseError && (
                  <Alert variant="destructive" className="rounded-md border-red-500/45 bg-red-950/30 text-red-200">
                    <AlertTitle className="text-sm text-red-200">Verification failed</AlertTitle>
                    <AlertDescription className="text-xs text-red-200/90">{sseError}</AlertDescription>
                  </Alert>
                )}
              </div>
            ) : null}

            {isQueued && !isCompleted && jobId && <JobStatusCard jobId={jobId} job={jobData ?? null} />}

            {shouldShowPlaceholder ? (
              <DashboardResultsPlaceholder />
            ) : (
              <div className="grid gap-4">
                <div className="grid gap-4 lg:grid-cols-[minmax(0,0.34fr)_minmax(0,0.66fr)] lg:items-stretch lg:gap-5">
                  <div className="h-full min-w-0">{topLeftPanel}</div>
                  <div className="h-full min-w-0">{topRightPanel}</div>
                </div>

                <div className="grid gap-4 lg:grid-cols-[minmax(0,0.34fr)_minmax(0,0.66fr)] lg:items-stretch lg:gap-5">
                  <DashboardActivityPanel
                    className="h-full min-w-0"
                    phase={phase}
                    verificationStatus={statusData?.status}
                    jobStatus={jobData?.status ?? null}
                    cacheStatus={cacheStatus}
                    hasTwitter={tokenResult ? Boolean(tokenResult.twitter) : undefined}
                    hasWebsite={tokenResult ? Boolean(tokenResult.website) : undefined}
                    hasTriggeredSse={hasTriggeredSse.current}
                    logs={logs}
                    error={sseError}
                  />

                  <div className="h-full min-w-0">
                    <div className="flex h-full min-w-0 flex-col gap-3">
                      {verificationResult?.isDrainer && verificationResult.drainReport && (
                        <DrainerWarning drainReport={verificationResult.drainReport} />
                      )}

                      {showProcessingResultsPlaceholder && (
                        <section className="h-full rounded-lg border border-white/12 bg-[#111111] p-4">
                          <div className="mb-2.5 flex items-center gap-2.5">
                            <span className="h-2.5 w-2.5 rounded-full bg-purple-400" />
                            <h3 className="text-xs tracking-[0.14em] text-white/64 uppercase">
                              2. Verification Results
                            </h3>
                          </div>
                          <div className="mb-3 border-t border-white/10" />
                          <p className="mb-3 text-xs text-white/45">
                            Verification is in progress. Live execution moved to queue workers.
                          </p>
                          <div className="rounded-md border border-white/12 bg-[#111111] p-3">
                            <p className="text-xs text-white/65">No verification report yet.</p>
                            <p className="mt-1 text-xs text-white/42">
                              Results will populate here automatically after queue processing completes.
                            </p>
                          </div>
                        </section>
                      )}

                      {!showProcessingResultsPlaceholder && !showFinalResults && (
                        <section className="h-full rounded-lg border border-white/12 bg-[#111111] p-4">
                          <div className="mb-2.5 flex items-center gap-2.5">
                            <span className="h-2.5 w-2.5 rounded-full bg-white/25" />
                            <h3 className="text-xs tracking-[0.14em] text-white/64 uppercase">
                              2. Verification Results
                            </h3>
                          </div>
                          <div className="mb-3 border-t border-white/10" />
                          <div className="rounded-md border border-white/12 bg-[#111111] p-3">
                            <p className="text-xs text-white/65">No verification report yet.</p>
                          </div>
                        </section>
                      )}

                      {showFinalResults && verificationResult && (
                        <ClaimVerification
                          verification={verificationResult}
                          className="h-full"
                          onExport={canExportReport ? handleExport : undefined}
                          isExportLoading={isExportLoading}
                        />
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        }
        queuePanel={<DashboardQueueSection />}
      />

      {/* Export preview dialog — shows the server-generated report PNG with copy/download actions */}
      <DialogPrimitive.Root
        open={isExportPreviewOpen}
        onOpenChange={(open) => {
          if (!open) {
            resetCopyState();
            setIsExportPreviewOpen(false);
          } else {
            setIsExportPreviewOpen(true);
          }
        }}
      >
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay
            className="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0
              data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-[#050506]/75 backdrop-blur-[2px]"
          />
          <DialogPrimitive.Content
            className="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0
              data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-1/2
              left-1/2 z-50 w-[min(96vw,980px)] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-white/15
              bg-[#0b0b0d] p-4 font-mono shadow-[0_30px_90px_rgba(0,0,0,0.65)]"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <DialogPrimitive.Title className="text-xs tracking-[0.14em] text-white/70 uppercase">
                Report Preview
              </DialogPrimitive.Title>
              <DialogPrimitive.Close asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="font-mono text-xs tracking-[0.14em] text-white/72 uppercase hover:bg-white/8
                    hover:text-white"
                >
                  Close
                </Button>
              </DialogPrimitive.Close>
            </div>

            <div className="overflow-hidden rounded-md border border-white/12 bg-[#060607]">
              <img src={reportImageUrl} alt="Verification report export preview" className="h-auto w-full" />
            </div>

            <div className="mt-3 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleCopyPreview}
                disabled={isCopyingExport}
                className="cursor-pointer border-white/20 bg-[#111111] font-mono text-xs tracking-[0.14em] text-white/82
                  uppercase transition-all duration-150 hover:border-white/35 hover:bg-white/8 hover:text-white
                  disabled:cursor-default disabled:border-white/12 disabled:text-white/40"
              >
                {isCopyingExport ? "Copying..." : didCopyExport ? "Copied" : "Copy to Clipboard"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleDownloadPreview}
                disabled={isDownloading}
                className="cursor-pointer border-white/20 bg-[#111111] font-mono text-xs tracking-[0.14em] text-white/82
                  uppercase transition-all duration-150 hover:border-white/35 hover:bg-white/8 hover:text-white
                  disabled:cursor-default disabled:border-white/12 disabled:text-white/40"
              >
                {isDownloading ? "Saving..." : "Download PNG"}
              </Button>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </section>
  );
};
