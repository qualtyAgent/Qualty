import type { ScanMessage, ScanResult } from "./types";

/**
 * Content-script entry point for fetching a scan.
 *
 * Always routes through the background service worker so caching, rate-limit
 * smoothing, and CORS handling live in a single place. Returns a discriminated
 * union — callers switch on `ok` and, for success, the `notScanned` sentinel.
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
