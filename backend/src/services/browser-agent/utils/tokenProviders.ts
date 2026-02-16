// ============================================
// utils/tokenProviders.ts — Dynamic token address providers
// ============================================
// Registry of external API providers that fetch real Solana token addresses.
// The Investigator LLM calls fetch_token_address with a "source" param,
// and this module routes to the correct provider function.
//
// Each provider hits a different API to get contextually appropriate tokens:
//   - live_pump: currently live-streaming tokens on pump.fun
//   - (future) migrated_pump: recently migrated tokens
//   - (future) trending: trending tokens by volume
//
// Adding a new source = add a fetcher function + register in PROVIDERS map.

import { HTTP_TIMEOUT } from '../config';

// ============================================
// TokenResult — what each provider returns per token
// ============================================
export interface TokenResult {
  mint: string; // Solana token mint address (base58)
  name: string; // Human-readable token name
  symbol: string; // Ticker symbol (e.g., "BONK")
  source: string; // Which provider supplied this (e.g., "live_pump")
}

// ============================================
// Provider function type — each provider takes a limit and returns tokens
// ============================================
type ProviderFn = (limit: number) => Promise<TokenResult[]>;

// ============================================
// fetchLivePump — fetch currently live-streaming tokens from pump.fun
// ============================================
// Hits the pump.fun frontend API to get tokens that are currently being
// live-streamed. These are real, active tokens — perfect for testing
// sites that deal with live or recently-created tokens.
//
// API: GET https://frontend-api-v3.pump.fun/coins/search-unrestricted
// Required: origin header (pump.fun CORS enforcement)
// Response: array of coin objects with mint, name, symbol, is_currently_live
async function fetchLivePump(limit: number): Promise<TokenResult[]> {
  // Build the URL with query params — limit controls how many tokens to fetch
  const url =
    `https://frontend-api-v3.pump.fun/coins/search-unrestricted` +
    `?limit=${limit}&offset=0&includeNsfw=false&order=desc&currentlyLive=true&sort=featured`;

  // AbortController for timeout — prevents hanging if pump.fun is slow/down
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), HTTP_TIMEOUT);

  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        // pump.fun requires origin header — returns 403 without it
        origin: 'https://pump.fun',
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
      },
    });

    // If the API returns an error, throw so we can handle it below
    if (!res.ok) {
      throw new Error(`pump.fun API returned ${res.status}`);
    }

    // Parse the JSON response — it's an array of coin objects
    // Cast needed because res.json() returns unknown in strict mode
    const coins = (await res.json()) as Array<{ mint: string; name: string; symbol: string }>;

    // Map each coin to our TokenResult format
    return coins.map((coin) => ({
      mint: coin.mint,
      name: coin.name,
      symbol: coin.symbol,
      source: 'live_pump',
    }));
  } finally {
    // Always clear the timeout to prevent event loop leaks
    clearTimeout(timeout);
  }
}

// ============================================
// PROVIDERS — registry mapping source names to fetcher functions
// ============================================
// To add a new source: create a fetcher function above, then add it here.
// The fetch_token_address tool reads the source param and looks it up in this map.
const PROVIDERS: Record<string, ProviderFn> = {
  live_pump: fetchLivePump,
  // Future providers:
  // migrated_pump: fetchMigratedPump,
  // trending: fetchTrending,
};

// ============================================
// fetchTokens — public entry point, called by the tool handler
// ============================================
// Looks up the source in the PROVIDERS map and calls the fetcher.
// Returns an empty array if the source is unknown (the tool handler
// formats this as an error message for the LLM).
export async function fetchTokens(source: string, limit: number): Promise<TokenResult[]> {
  const provider = PROVIDERS[source];
  if (!provider) {
    return []; // Unknown source — tool handler will tell the LLM
  }

  // Clamp limit to 1–5 range to prevent abuse
  const clampedLimit = Math.max(1, Math.min(5, limit));
  return provider(clampedLimit);
}

// ============================================
// getAvailableSources — list all registered source names
// ============================================
// Used by the tool handler to tell the LLM what sources are available
// if it passes an unknown source.
export function getAvailableSources(): string[] {
  return Object.keys(PROVIDERS);
}
