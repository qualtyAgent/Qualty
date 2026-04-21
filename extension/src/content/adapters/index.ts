import { axiomAdapter } from "./axiom";
import { birdeyeAdapter } from "./birdeye";
import { dexscreenerAdapter } from "./dexscreener";
import { gmgnAdapter } from "./gmgn";
import { pumpfunAdapter } from "./pumpfun";
import type { DexAdapter } from "./types";

/**
 * Registry of DEX adapters. `content/index.ts` iterates in order and picks
 * the first one whose `matches()` returns true for `location.host`.
 */
export const ADAPTERS: readonly DexAdapter[] = [
  pumpfunAdapter,
  dexscreenerAdapter,
  axiomAdapter,
  gmgnAdapter,
  birdeyeAdapter,
];

export const pickAdapter = (host: string): DexAdapter | null => {
  return ADAPTERS.find((adapter) => adapter.matches(host)) ?? null;
};
