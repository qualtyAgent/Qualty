// ============================================
// utils/safeUrl.ts — URL normalization helper
// ============================================
// Ensures a URL string has a protocol prefix. Used in multiple places
// to handle user-provided URLs that may or may not include "https://".

// Ensure a URL starts with a protocol. Defaults to https:// if missing.
export function ensureHttps(url: string): string {
  return url.startsWith('http') ? url : 'https://' + url;
}
