// ============================================
// dexscreener.ts — Zod schemas for the DexScreener API
// ============================================
// Runtime validation for the /tokens/v1/{chain}/{address} endpoint.
// Only includes fields we actually use in token-metadata.service.ts.

import { z } from 'zod';

// ============================================
// Schemas
// ============================================

// A website link from the info section (e.g. { url: "https://bonk.com", label: "Website" })
const DexScreenerWebsiteSchema = z.object({
  url: z.string(),
  label: z.string(),
});

// A social media link (e.g. { url: "https://twitter.com/bonk", type: "twitter" })
const DexScreenerSocialSchema = z.object({
  url: z.string(),
  type: z.string(),
});

// Token metadata section — images, websites, socials. Optional on unverified tokens.
const DexScreenerInfoSchema = z.object({
  imageUrl: z.string().optional(),
  websites: z.array(DexScreenerWebsiteSchema).optional(),
  socials: z.array(DexScreenerSocialSchema).optional(),
});

// A single trading pair returned by the API.
// We use baseToken for identity, liquidity for ranking, info for social links.
const DexScreenerPairSchema = z.object({
  // Always present — core pair identity and market data
  baseToken: z.object({
    address: z.string(),
    name: z.string(),
    symbol: z.string(),
  }),
  liquidity: z.object({ usd: z.number() }), // Every DEX pair has liquidity data
  url: z.string(), // DexScreener always generates a URL for the pair

  // Nullable — tokens like wrapped SOL have no marketCap/fdv
  marketCap: z.number().nullable().optional(),
  fdv: z.number().nullable().optional(),

  // Optional — only present on verified/claimed tokens
  info: DexScreenerInfoSchema.optional(),
});

// The endpoint returns a flat array of pairs (could be empty for unknown tokens)
export const DexScreenerResponseSchema = z.array(DexScreenerPairSchema);

// ============================================
// Inferred types
// ============================================

export type DexScreenerPair = z.infer<typeof DexScreenerPairSchema>;
export type DexScreenerInfo = z.infer<typeof DexScreenerInfoSchema>;
export type DexScreenerWebsite = z.infer<typeof DexScreenerWebsiteSchema>;
export type DexScreenerSocial = z.infer<typeof DexScreenerSocialSchema>;
