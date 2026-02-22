/**
 * Merged token metadata from DexScreener and pump.fun.
 * Represents the normalized output of TokenMetadataService.fetchToken().
 */
export interface Token {
  // ============================
  // Core identity
  // ============================

  /** Solana contract address. */
  address: string;
  /** Token display name, e.g. `"ExampleToken"`. */
  name: string;
  /** Token ticker symbol, e.g. `"EXT"`. */
  symbol: string;

  // ============================
  // Metadata
  // ============================

  /** Token image URL (DexScreener CDN or Pinata-rewritten IPFS). */
  image?: string;
  /** USD market cap at the time of extraction. */
  marketCap: number;
  /** USD liquidity at the time of extraction. */
  liquidity: number;
  /** DexScreener pair URL, e.g. `"https://dexscreener.com/solana/..."`. */
  dexUrl?: string;

  // ============================
  // Websites
  // ============================

  /** Primary website URL from token metadata. */
  website?: string;
  /** All website entries from DexScreener `info.websites`. */
  websites: { url: string; label: string }[];

  // ============================
  // Socials
  // ============================

  /** X/Twitter profile URL, e.g. `"https://x.com/exampletoken"`. */
  twitter?: string;
  /** Telegram group URL. */
  telegram?: string;
}
