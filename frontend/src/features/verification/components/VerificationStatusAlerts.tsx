import { Clock3, Loader2 } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "../../../components/ui/alert";
import { useVerificationStore } from "../store";

/**
 * Status alert banners shown at the top of the verification results area.
 *
 * Reads all state directly from the Zustand verification store —
 * no props needed. Renders contextual alerts for loading, remote
 * processing, local extraction, and error states.
 * Returns `null` when no alerts are active.
 */
export const VerificationStatusAlerts: React.FC = () => {
  const mode = useVerificationStore((s) => s.mode);
  const statusLoading = useVerificationStore((s) => s.statusLoading);
  const statusData = useVerificationStore((s) => s.statusData);
  const showRemoteProcessingNotice = useVerificationStore((s) => s.showRemoteProcessingNotice);
  const isExtracting = useVerificationStore((s) => s.isExtracting);
  const sseError = useVerificationStore((s) => s.sseError);

  // Derived from statusData — whether any data has arrived from the status endpoint
  const hasStatusData = Boolean(statusData);
  const isSprinterMode = mode === "sprinter";

  // Nothing to show — no active status conditions
  const hasAnyAlert = (statusLoading && !hasStatusData) || showRemoteProcessingNotice || isExtracting || sseError;
  if (!hasAnyAlert) return null;

  return (
    <div className="space-y-2.5 font-mono">
      {statusLoading && !hasStatusData && (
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

      {isExtracting && isSprinterMode && (
        <Alert className="rounded-md border-purple-500/30 bg-purple-500/6">
          <Loader2 className="animate-spin text-purple-300" />
          <AlertTitle className="text-sm text-purple-200">Crawling web</AlertTitle>
          <AlertDescription className="text-xs text-purple-200/80">
            Fetching token metadata and scanning the website for contract address and social links.
          </AlertDescription>
        </Alert>
      )}

      {isExtracting && !isSprinterMode && (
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
  );
};
