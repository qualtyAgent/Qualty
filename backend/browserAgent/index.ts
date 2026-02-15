// ============================================
// index.ts — Public API for the v3 browser agent
// ============================================
// Re-exports the main verifyClaims function so external code
// can import from "browserAgent3" or "browserAgent3/index".

export { verifyClaims } from "./orchestrator";
