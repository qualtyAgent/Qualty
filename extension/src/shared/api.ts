import type { ScanMessage, ScanResult } from "./types";

/**
 * Content-script entry point for fetching a scan.
 *
 * Always routes through the background service worker so CORS bypass and the
 * outbound HTTPS call live in a single MV3-compliant place. The worker is a
 * stateless proxy — every call triggers a fresh fetch against the Qualty
 * public API, so hovering a pill always reflects the current scan status.
 */
export const fetchScan = async (address: string): Promise<ScanResult> => {
  const message: ScanMessage = { type: "scan", address };
  try {
    return await chrome.runtime.sendMessage<ScanMessage, ScanResult>(message);
  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    return { ok: false, status: 0, error: errorMessage };
  }
};
