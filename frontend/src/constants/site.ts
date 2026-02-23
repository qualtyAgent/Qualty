/**
 * Whether the site is in "coming soon" mode (landing page only).
 *
 * Set via `VITE_COMING_SOON=true` build arg in deploy scripts.
 * Defaults to `false` (full app) in local development.
 */
export const isComingSoonMode = import.meta.env.VITE_COMING_SOON === "true";
