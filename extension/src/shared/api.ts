import type { ScanMessage, ScanResult } from "./types";

/**
 * Content-script entry point for fetching a scan.
 *
 * Always routes through the background service worker so caching, rate-limit
 * smoothing, and CORS handling live in a single place. Pass `force: true` to
 * skip the worker's 30s cache and hit the API fresh — used by the hover
 * refresh path so the user always sees the latest scan status.
 */
export const fetchScan = async (address: string, options: { force?: boolean } = {}): Promise<ScanResult> => {
  const message: ScanMessage = { type: "scan", address, force: options.force };
  try {
    return await chrome.runtime.sendMessage<ScanMessage, ScanResult>(message);
  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    return { ok: false, status: 0, error: errorMessage };
  }
};
