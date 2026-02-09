// ============================================
// api.ts — API configuration constants
// ============================================
// Centralized API URL constant. In development, Vite's proxy handles
// forwarding /api/* requests to Express, so we use a relative path.
// In production, Express serves both the static files and the API
// from the same origin, so the relative path also works.
//
// This follows stream-dot-fun's pattern of separating constants
// into their own files for easy modification and reuse.

export const API_BASE = "/api";
