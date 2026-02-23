import { Injectable } from '@nestjs/common';

import { DexScreenerPair, DexScreenerResponseSchema } from '../types/dexscreener';
import { PumpFunCoinSchema } from '../types/pumpfun';
import { Token } from '../types/token';

const DEXSCREENER_API = 'https://api.dexscreener.com/tokens/v1';
const PUMPFUN_API = 'https://frontend-api-v3.pump.fun/coins-v2';

// ============================
// Helpers
// ============================

/**
 * Rewrites IPFS image URLs to use the pump.fun Pinata gateway for reliable loading.
 * Handles two common formats from pump.fun tokens:
 *   - `ipfs://QmAbc123...` — bare IPFS protocol URL
 *   - `https://cf-ipfs.com/ipfs/QmAbc123...` — gateway-wrapped IPFS URL
 * Non-IPFS URLs (DexScreener CDN, DigitalOcean Spaces, etc.) are returned unchanged.
 */
const rewriteIpfsUrl = (url: string): string => {
  // Match bare IPFS protocol: ipfs://QmAbc123...
  const bareMatch = url.match(/^ipfs:\/\/(.+)/i);
  if (bareMatch) return `https://pump.mypinata.cloud/ipfs/${bareMatch[1]}`;

  // Match gateway-style: https://anything.com/ipfs/QmAbc123...
  const gatewayMatch = url.match(/\/ipfs\/(.+)/i);
  if (gatewayMatch) return `https://pump.mypinata.cloud/ipfs/${gatewayMatch[1]}`;

  // Not an IPFS URL — return unchanged
  return url;
};

/**
 * Merges token data from DexScreener and pump.fun into a single Token.
 * DexScreener takes priority for all fields because it has higher-quality data
 * (CDN images, richer website array, accurate liquidity). pump.fun fills in
 * any gaps — twitter, website, image — that DexScreener might be missing.
 */
const mergeTokenData = (dex: Token | null, pump: Token | null): Token | null => {
  // If only one source returned data, use that directly
  if (!dex && !pump) return null;
  if (!dex) return pump!;
  if (!pump) return dex;

  // DexScreener is the base — pump.fun fills gaps
  return {
    // Core identity always from DexScreener (more reliable naming)
    address: dex.address,
    name: dex.name,
    symbol: dex.symbol,

    // Image: prefer DexScreener CDN, fall back to pump.fun IPFS
    // (IPFS URLs are rewritten to Pinata gateway by fetchToken)
    image: dex.image ?? pump.image,

    // Market data: DexScreener is more accurate for actively traded tokens
    marketCap: dex.marketCap || pump.marketCap,
    liquidity: dex.liquidity, // pump.fun has no liquidity data

    // DexScreener-only field (pump.fun tokens don't have a DexScreener page)
    dexUrl: dex.dexUrl,

    // Websites: DexScreener has a richer array, fall back to pump.fun single entry
    website: dex.website ?? pump.website,
    websites: dex.websites.length > 0 ? dex.websites : pump.websites,

    // Socials: fill from pump.fun if DexScreener is missing
    twitter: dex.twitter ?? pump.twitter,
    telegram: dex.telegram ?? pump.telegram,
  };
};

// ============================
// Service
// ============================

@Injectable()
export class TokenMetadataService {
  /**
   * Fetches token metadata from DexScreener and pump.fun in parallel,
   * merges the results with DexScreener priority, and rewrites any
   * IPFS image URLs to use the Pinata gateway.
   * Returns null if neither source has data for this address.
   */
  async fetchToken(address: string): Promise<Token | null> {
    // Fire both requests simultaneously — Promise.allSettled ensures
    // one failing doesn't prevent us from using the other's result.
    const [dexResult, pumpResult] = await Promise.allSettled([
      this.fetchFromDexScreener(address),
      this.fetchFromPumpFun(address),
    ]);

    // Extract the Token from each settled promise (null if rejected or returned null)
    const dex = dexResult.status === 'fulfilled' ? dexResult.value : null;
    const pump = pumpResult.status === 'fulfilled' ? pumpResult.value : null;

    // Merge with DexScreener priority
    const merged = mergeTokenData(dex, pump);
    if (!merged) return null;

    // Rewrite IPFS image URLs (common for pump.fun tokens) to Pinata gateway
    if (merged.image) {
      merged.image = rewriteIpfsUrl(merged.image);
    }

    return merged;
  }

  // ============================
  // Individual data source fetchers (private implementation detail)
  // ============================

  /**
   * Fetches token metadata from DexScreener's pair API.
   * Picks the pair with the highest USD liquidity if multiple pairs exist.
   * Returns null on network errors, non-200 responses, or invalid data.
   */
  private async fetchFromDexScreener(address: string): Promise<Token | null> {
    try {
      const res = await fetch(`${DEXSCREENER_API}/solana/${encodeURIComponent(address)}`);
      if (!res.ok) return null;

      // Validate the API response against our Zod schema.
      // safeParse returns { success, data } or { success, error } — never throws.
      const parsed = DexScreenerResponseSchema.safeParse(await res.json());
      if (!parsed.success || parsed.data.length === 0) return null;

      // Pick the pair with the highest USD liquidity — that's the most relevant market.
      const pair: DexScreenerPair = parsed.data.reduce((best, p) => (p.liquidity.usd > best.liquidity.usd ? p : best));

      // Pull social links and images from the optional info section
      const websites = pair.info?.websites ?? [];
      const socials = pair.info?.socials ?? [];

      // Find the primary website (labeled "Website"), fall back to first entry
      const mainWebsite = websites.find((w) => w.label === 'Website')?.url || websites[0]?.url;
      const twitter = socials.find((s) => s.type === 'twitter')?.url;
      const telegram = socials.find((s) => s.type === 'telegram')?.url;

      return {
        address: pair.baseToken.address,
        name: pair.baseToken.name,
        symbol: pair.baseToken.symbol,
        image: pair.info?.imageUrl,
        website: mainWebsite,
        websites,
        twitter,
        telegram,
        marketCap: pair.marketCap ?? pair.fdv ?? 0,
        liquidity: pair.liquidity.usd,
        dexUrl: pair.url,
      };
    } catch (err: unknown) {
      // Catch network errors, DNS failures, etc. and return null
      // so the merge logic can still use pump.fun's result.
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[API] DexScreener fetch failed for ${address}: ${message}`);
      return null;
    }
  }

  /**
   * Fetches token metadata from pump.fun's coin API.
   * Has a 5-second timeout to prevent hanging on slow responses.
   * Normalizes X/Twitter URLs into clean `https://x.com/<handle>` format.
   * Returns null on network errors, non-200 responses, or invalid data.
   */
  private async fetchFromPumpFun(address: string): Promise<Token | null> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);

      const res = await fetch(`${PUMPFUN_API}/${encodeURIComponent(address)}`, {
        headers: {
          Accept: 'application/json',
          Origin: 'https://pump.fun',
          'User-Agent': 'Mozilla/5.0 (compatible; Qualty/1.0)',
        },
        signal: controller.signal,
      });

      clearTimeout(timeout);
      if (!res.ok) return null;

      // Validate the pump.fun response — returns null if the shape doesn't match
      const parsed = PumpFunCoinSchema.safeParse(await res.json());
      if (!parsed.success) return null;

      const data = parsed.data;

      // Normalize the twitter field into a clean x.com URL.
      // pump.fun sometimes stores it as a full URL, sometimes just a handle.
      let twitter = '';
      if (data.twitter) {
        const handleMatch = data.twitter.match(/(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/(@?[\w]+)/i);
        if (handleMatch) {
          const handle = handleMatch[1].replace(/^@/, '');
          twitter = `https://x.com/${handle}`;
        } else {
          twitter = data.twitter;
        }
      }

      return {
        address: data.mint,
        name: data.name,
        symbol: data.symbol,
        image: data.image_uri,
        website: data.website,
        websites: data.website ? [{ url: data.website, label: 'Website' }] : [],
        twitter,
        marketCap: data.usd_market_cap,
        liquidity: 0,
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[API] pump.fun fetch failed for ${address}: ${message}`);
      return null;
    }
  }
}
