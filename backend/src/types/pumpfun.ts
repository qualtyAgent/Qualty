// ============================================
// pumpfun.ts — Zod schema for the pump.fun API
// ============================================
// Runtime validation for the /coins-v2/{address} endpoint.
// Only includes fields we actually use in token-metadata.service.ts.

import { z } from 'zod';

// ============================================
// Schema
// ============================================

// A single coin object from the pump.fun API.
// `mint` is the on-chain token address (our primary identifier).
// Social fields (twitter, website) are simple strings — no nested objects.
export const PumpFunCoinSchema = z.object({
  // Always present — every pump.fun coin has these core fields
  mint: z.string(),
  name: z.string(),
  symbol: z.string(),
  image_uri: z.string(), // IPFS URL for the token image
  usd_market_cap: z.number(),

  // Optional — not every token has social links
  website: z.string().optional(),
  twitter: z.string().optional(),
});

// ============================================
// Inferred type
// ============================================

export type PumpFunCoin = z.infer<typeof PumpFunCoinSchema>;
