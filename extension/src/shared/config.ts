/**
 * Extension-wide configuration.
 *
 * `API_BASE_URL` switches on Vite's `import.meta.env.MODE`:
 * - dev build (`vite` / `vite dev`) → local backend on port 3000
 * - prod build (`vite build`) → qualty.io
 *
 * Any host used here must also appear in `manifest.config.ts` `host_permissions`
 * so the MV3 service worker can fetch it cross-origin.
 */

const DEV_API = "http://localhost:3000/api/v2";
const PROD_API = "https://qualty.io/api/v2";

export const API_BASE_URL = import.meta.env.MODE === "production" ? PROD_API : DEV_API;

/** Where the extension sends users when they click "See full verification". */
export const DASHBOARD_BASE_URL =
  import.meta.env.MODE === "production" ? "https://qualty.io/dashboard" : "http://localhost:5173/dashboard";

/** Cache TTL in milliseconds for a single address's scan result. */
export const SCAN_CACHE_TTL_MS = 30_000;
