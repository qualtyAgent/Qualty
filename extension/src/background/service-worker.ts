/**
 * MV3 service worker — the extension's only outbound fetcher + cache.
 *
 * Flow:
 *   content script → `chrome.runtime.sendMessage({ type: "scan", address })`
 *   this worker    → in-memory cache (30s) → fallback to chrome.storage.local
 *                  → fallback to `fetch(API_BASE_URL/public/tokens/:address)`
 *                  → sendResponse back to the content script
 *
 * Service workers in MV3 are killed aggressively (~30s idle), so the in-memory
 * Map is a best-effort fast path. The persisted `chrome.storage.local` copy is
 * what actually survives worker restarts.
 *
 * CORS: extension service workers bypass CORS for origins listed in
 * `manifest.config.ts` `host_permissions`, so no backend change is needed.
 */

import { API_BASE_URL, SCAN_CACHE_TTL_MS } from "../shared/config";
import { isValidMint } from "../shared/solana";
import type { ScanMessage, ScanResult, TokenScanResponse } from "../shared/types";

interface CacheEntry {
  fetchedAt: number;
  result: ScanResult;
}

const memoryCache = new Map<string, CacheEntry>();
const STORAGE_PREFIX = "scan:";

const cacheKey = (address: string): string => `${STORAGE_PREFIX}${address}`;

const isFresh = (entry: CacheEntry): boolean => Date.now() - entry.fetchedAt < SCAN_CACHE_TTL_MS;

/** Load a cached entry from `chrome.storage.local`, if one exists and hasn't expired. */
const loadFromStorage = async (address: string): Promise<CacheEntry | null> => {
  const key = cacheKey(address);
  const record = await chrome.storage.local.get(key);
  const entry = record[key] as CacheEntry | undefined;
  if (!entry) return null;
  if (!isFresh(entry)) {
    await chrome.storage.local.remove(key);
    return null;
  }
  return entry;
};

const saveToStorage = async (address: string, entry: CacheEntry): Promise<void> => {
  await chrome.storage.local.set({ [cacheKey(address)]: entry });
};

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

const handleScan = async (address: string, force: boolean): Promise<ScanResult> => {
  if (!isValidMint(address)) {
    return { ok: false, status: 400, error: "Invalid mint address" };
  }

  if (!force) {
    const hit = memoryCache.get(address);
    if (hit && isFresh(hit)) return hit.result;

    const persisted = await loadFromStorage(address);
    if (persisted) {
      memoryCache.set(address, persisted);
      return persisted.result;
    }
  }

  const result = await fetchScan(address);

  // Only cache successful and "not scanned" responses. Network/5xx errors shouldn't
  // poison the cache for 30 seconds — users should retry immediately on recovery.
  if (result.ok) {
    const entry: CacheEntry = { fetchedAt: Date.now(), result };
    memoryCache.set(address, entry);
    // Storage writes are best-effort — failure to persist shouldn't drop the
    // response, but we still log so quota / permission problems aren't silent.
    saveToStorage(address, entry).catch((err: unknown) => {
      console.warn("[Qualty] Failed to persist scan cache", err);
    });
  }

  return result;
};

chrome.runtime.onMessage.addListener(
  (message: ScanMessage, _sender, sendResponse: (response: ScanResult) => void): boolean => {
    if (message?.type !== "scan") {
      sendResponse({ ok: false, status: 400, error: "Unknown message type" });
      return false;
    }

    handleScan(message.address, message.force === true)
      .then(sendResponse)
      .catch((err: unknown) => {
        const errorMessage = err instanceof Error ? err.message : String(err);
        sendResponse({ ok: false, status: 0, error: errorMessage });
      });

    // Returning true keeps the message channel open for the async sendResponse.
    return true;
  },
);
