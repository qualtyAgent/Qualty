/**
 * MV3 service worker — stateless proxy to the Qualty public API.
 *
 * Flow:
 *   content script → `chrome.runtime.sendMessage({ type: "scan", address })`
 *   this worker    → validate mint → fetch `qualty.io/api/v2/public/tokens/:address`
 *                  → sendResponse back to the content script
 *
 * No caching: every hover triggers a fresh fetch so the user always sees the
 * current scan status. State transitions (not_verified → extracting → pending
 * → completed) reflect on the next hover without any client-side storage.
 *
 * CORS: extension service workers bypass CORS for origins listed in
 * `manifest.config.ts` `host_permissions`, so no backend change is needed.
 */

import { API_BASE_URL } from "../shared/config";
import { isValidMint } from "../shared/solana";
import type { ScanMessage, ScanResult, TokenScanResponse } from "../shared/types";

const fetchScan = async (address: string): Promise<ScanResult> => {
  const url = `${API_BASE_URL}/public/tokens/${encodeURIComponent(address)}`;
  let response: Response;
  try {
    response = await fetch(url, { method: "GET", headers: { accept: "application/json" } });
  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    return { ok: false, status: 0, error: errorMessage };
  }

  if (response.status === 404) return { ok: true, notScanned: true };

  if (!response.ok) {
    return { ok: false, status: response.status, error: `${response.status} ${response.statusText}` };
  }

  const data = (await response.json()) as TokenScanResponse;
  return { ok: true, data };
};

chrome.runtime.onMessage.addListener(
  (message: ScanMessage, _sender, sendResponse: (response: ScanResult) => void): boolean => {
    if (message?.type !== "scan") {
      sendResponse({ ok: false, status: 400, error: "Unknown message type" });
      return false;
    }
    if (!isValidMint(message.address)) {
      sendResponse({ ok: false, status: 400, error: "Invalid mint address" });
      return false;
    }

    fetchScan(message.address)
      .then(sendResponse)
      .catch((err: unknown) => {
        const errorMessage = err instanceof Error ? err.message : String(err);
        sendResponse({ ok: false, status: 0, error: errorMessage });
      });

    // Returning true keeps the message channel open for the async sendResponse.
    return true;
  },
);
