// ============================================
// types.ts — Shared TypeScript interfaces
// ============================================
// Interfaces are like blueprints that define the shape of data.
// They don't produce any runtime code — they just tell TypeScript
// what fields an object should have and what types those fields are.
// This catches bugs at compile time (before your code even runs).

// Token represents all the data we fetch about a crypto token
// from the DexScreener API. This is the main data structure
// that flows through the entire app.
export interface Token {
  address: string; // The contract address (e.g. "2EYvsk..." for Solana, "0x..." for Base)
  chain: string; // Which blockchain: "solana" or "base"
  name: string; // Human-readable name (e.g. "streamdotfun")
  symbol: string; // Ticker symbol (e.g. "STREAM")
  image: string; // URL to the token's logo image
  website: string; // The main website URL (first one found, or empty string)
  websites: { url: string; label: string }[]; // All websites listed (could have multiple)
  twitter?: string; // X/Twitter URL if listed (optional — the ? means it might not exist)
  telegram?: string; // Telegram URL if listed (optional)
  marketCap: number; // Market capitalization in USD
  liquidity: number; // Available liquidity in USD (how much $ is in the trading pool)
  dexUrl: string; // Direct link to this token on DexScreener
}

// TwitterAnalysis is what we get back after analyzing a project's
// X/Twitter account with Claude Haiku. It's intentionally simple —
// just the raw claims the project makes, no interpretation.
export interface TwitterAnalysis {
  handle: string; // The X/Twitter username (e.g. "streamdotfun")
  bio: string; // The account's bio/description text
  followers: number; // How many followers the account has
  claims: string[]; // List of things the project claims to do/build
  // Each claim is a sentence like "Project claims to build a DEX"
}
