import { Loader2 } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useEffect, useRef, useState } from "react";

import { Button } from "../../../components/ui/button";
import { getReportImageUrl } from "../utils/reportImage";

interface ExportReportDialogProps {
  /** Whether the dialog is open. */
  open: boolean;
  /** Called when the dialog wants to change open state (e.g. overlay click, Escape key). */
  onOpenChange: (open: boolean) => void;
  /** Solana token address — used to build the report image URL and download filename. */
  address: string;
}

/** Shared button classes for the dialog action buttons (copy, download, close). */
const ACTION_BUTTON_CLASSES = [
  "cursor-pointer border-white/20 bg-[#111111] font-mono text-xs tracking-[0.14em]",
  "text-white/82 uppercase transition-all duration-150",
  "hover:border-white/35 hover:bg-white/8 hover:text-white",
  "disabled:cursor-default disabled:border-white/12 disabled:text-white/40",
].join(" ");

/**
 * Full-screen preview dialog for the server-generated PNG report card.
 *
 * Opens immediately when `open` flips to true and shows a loading spinner
 * inside the dialog while the backend generates the image. Copy and download
 * buttons are disabled until the image finishes loading.
 */
export const ExportReportDialog: React.FC<ExportReportDialogProps> = ({ open, onOpenChange, address }) => {
  // --- Image loading state ---
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageError, setImageError] = useState(false);

  // --- Copy / download state ---
  const [isCopying, setIsCopying] = useState(false);
  const [didCopy, setDidCopy] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);

  /** Ref for the setTimeout that resets the "Copied" label after 2s. */
  const copyResetTimeoutRef = useRef<number | null>(null);

  const reportImageUrl = getReportImageUrl(address);

  /** Safe filename for the download (e.g. `qualty-report-7xkxtg2c.png`). */
  const reportFilename = `qualty-report-${(address ?? "token").slice(0, 12).toLowerCase()}.png`;

  // Reset state on open/close transitions.
  // On open: image will remount and start loading — reset the loaded/error flags.
  // On close: clear copy/download feedback so it's fresh next time.
  useEffect(() => {
    if (open) {
      setImageLoaded(false);
      setImageError(false);
    } else {
      setDidCopy(false);
      setIsCopying(false);
      setIsDownloading(false);

      if (copyResetTimeoutRef.current !== null) {
        window.clearTimeout(copyResetTimeoutRef.current);
        copyResetTimeoutRef.current = null;
      }
    }
  }, [open]);

  // Clean up the copy-feedback timeout on unmount.
  useEffect(() => {
    return () => {
      if (copyResetTimeoutRef.current !== null) window.clearTimeout(copyResetTimeoutRef.current);
    };
  }, []);

  /** Fetch the report PNG from the backend and write it to the clipboard. */
  const handleCopy = async (): Promise<void> => {
    if (isCopying) return;
    if (!navigator.clipboard || typeof ClipboardItem === "undefined") return;

    try {
      setIsCopying(true);
      setDidCopy(false);
      const response = await fetch(reportImageUrl);
      const blob = await response.blob();
      const mimeType = blob.type?.startsWith("image/") ? blob.type : "image/png";
      await navigator.clipboard.write([new ClipboardItem({ [mimeType]: blob })]);
      setDidCopy(true);

      // Reset the "Copied" label back to "Copy to Clipboard" after 2 seconds
      if (copyResetTimeoutRef.current !== null) {
        window.clearTimeout(copyResetTimeoutRef.current);
      }
      copyResetTimeoutRef.current = window.setTimeout(() => {
        setDidCopy(false);
        copyResetTimeoutRef.current = null;
      }, 2000);
    } catch {
      // Silently fail — the button state resets on its own
    } finally {
      setIsCopying(false);
    }
  };

  /**
   * Trigger a browser download of the report PNG.
   *
   * Cross-origin URLs ignore the `download` attribute — the browser navigates
   * to the image instead of saving it. To work around this, we fetch the image
   * as a blob, create a same-origin blob URL, and trigger the download from that.
   */
  const handleDownload = async (): Promise<void> => {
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

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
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
          {/* Header — title + close button */}
          <div className="mb-3 flex items-center justify-between gap-2">
            <DialogPrimitive.Title className="text-xs tracking-[0.14em] text-white/70 uppercase">
              Report Preview
            </DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <Button type="button" variant="outline" size="sm" className={ACTION_BUTTON_CLASSES}>
                Close
              </Button>
            </DialogPrimitive.Close>
          </div>

          {/* Report image preview — shows a spinner until the backend finishes generating the PNG */}
          <div className="overflow-hidden rounded-md border border-white/12 bg-[#060607]">
            {!imageLoaded && !imageError && (
              <div className="flex h-64 items-center justify-center">
                <Loader2 className="h-6 w-6 animate-spin text-white/40" />
              </div>
            )}

            {imageError && (
              <div className="flex h-64 items-center justify-center">
                <p className="text-xs text-white/45">Failed to load report image.</p>
              </div>
            )}

            {/* Hidden until loaded to prevent a broken-image flash while the backend generates */}
            <img
              src={reportImageUrl}
              alt="Verification report export preview"
              className={imageLoaded ? "h-auto w-full" : "hidden"}
              onLoad={() => setImageLoaded(true)}
              onError={() => setImageError(true)}
            />
          </div>

          {/* Action buttons — disabled while image is still loading */}
          <div className="mt-3 flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleCopy}
              disabled={!imageLoaded || isCopying}
              className={ACTION_BUTTON_CLASSES}
            >
              {isCopying ? "Copying..." : didCopy ? "Copied" : "Copy to Clipboard"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleDownload}
              disabled={!imageLoaded || isDownloading}
              className={ACTION_BUTTON_CLASSES}
            >
              {isDownloading ? "Saving..." : "Download PNG"}
            </Button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
};
