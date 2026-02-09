// ============================================
// api/client.ts — Centralized API client
// ============================================
// This module handles all communication with our Express backend.
// Instead of scattering fetch() calls throughout components, we
// centralize them here. This gives us:
//
// 1. One place to change if the API structure changes
// 2. Consistent error handling across all API calls
// 3. TypeScript types for request/response data
//
// Pattern borrowed from stream-dot-fun's api/client.ts, but simplified
// since we only have one endpoint and don't need axios or auth headers.

import { API_BASE } from "../constants/api";

// ============================================
// Response types
// ============================================
// These interfaces describe the shape of our API responses.
// They mirror the backend types (src/types.ts) so TypeScript
// can catch type mismatches at compile time.

// Token metadata from DexScreener (same shape as backend Token interface)
export interface Token {
  address: string;
  chain: string;
  name: string;
  symbol: string;
  image: string;
  website: string;
  websites: { url: string; label: string }[];
  twitter?: string;
  telegram?: string;
  marketCap: number;
  liquidity: number;
  dexUrl: string;
}

// Domain quality check result from filter.ts
export interface Tier1Result {
  passed: boolean; // true = domain is acceptable
  domainType?: string; // "custom" or "developer" (only if passed)
  reason?: string; // Why it was rejected (only if !passed)
}

// X/Twitter analysis from twitter.ts → Claude Haiku
export interface TwitterAnalysis {
  handle: string; // The @handle
  bio: string; // Account bio text
  followers: number; // Follower count
  claims: string[]; // What the project claims to do/build
}

// The complete API response shape — what GET /api/check/:address returns
export interface CheckResult {
  token: Token;
  tier1: Tier1Result | null; // null if no website
  twitter: TwitterAnalysis | null; // null if no twitter or API keys missing
  error?: string; // Optional error message (e.g. "No website linked")
}

// ============================================
// checkToken — Main API call
// ============================================
// Fetches token data from our backend by contract address.
// Returns a CheckResult on success, or throws an Error on failure.
//
// This is the ONLY API call in the entire frontend — the backend
// handles all the complexity (DexScreener, SocialData, Claude Haiku).
export const checkToken = async (address: string): Promise<CheckResult> => {
  // fetch() is the browser's built-in function for making HTTP requests.
  // encodeURIComponent() makes the address URL-safe (escapes special chars).
  //
  // In development, Vite's proxy forwards /api/* to Express on port 3000.
  // In production, Express serves both the static files AND the API,
  // so the relative URL /api/... works in both environments.
  const res = await fetch(`${API_BASE}/check/${encodeURIComponent(address)}`);

  // Parse the JSON response body into a JavaScript object.
  // We cast it to `any` first because the response might be an error object
  // (with just { error: "..." }) or a full CheckResult.
  const data = await res.json();

  // If the response has an error AND no token data, it's a real error
  // (like "Token not found"). Throw it so the calling component can
  // catch it and show an error message.
  //
  // Note: the API can return BOTH an error AND token data (for the
  // "No website linked" case). We still want to show the token card
  // in that case, so we only throw when there's NO token.
  if (data.error && !data.token) {
    throw new Error(data.error);
  }

  // Return the typed result
  return data as CheckResult;
};
