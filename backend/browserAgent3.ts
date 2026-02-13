// ============================================
// browserAgent3.ts — Thin re-export
// ============================================
// The v3 browser agent implementation has been refactored into
// the browserAgent3/ folder. This file re-exports the public API
// so existing imports (e.g., from index.ts) continue to work.

export { verifyClaims } from "./browserAgent3/index";
