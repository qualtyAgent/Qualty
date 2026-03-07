import { Injectable, Logger } from '@nestjs/common';

import { DexScreenerPair, DexScreenerResponseSchema } from '../types/dexscreener';
import { PumpFunCoinSchema } from '../types/pumpfun';
import { Token } from '../types/token';
import { rewriteIpfsUrl } from '../utils/ipfs';
import { isTwitterProfileUrl, NON_HANDLE_PATHS } from '../utils/twitter';

const DEXSCREENER_API = 'https://api.dexscreener.com/tokens/v1';
const PUMPFUN_API = 'https://frontend-api-v3.pump.fun/coins-v2';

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

    // Socials: fill from pump.fun if DexScreener is missing.
    // DexScreener sometimes returns community URLs (x.com/i/communities/...) instead
    // of profile URLs — treat those as missing so we fall through to pump.fun.
    twitter: (dex.twitter && isTwitterProfileUrl(dex.twitter) ? dex.twitter : undefined) ?? pump.twitter,
    telegram: dex.telegram ?? pump.telegram,
  };
};

// ============================
// Service
// ============================

@Injectable()
export class TokenMetadataService {
  private readonly logger = new Logger(TokenMetadataService.name);

  /**
   * Fetches token metadata from DexScreener and pump.fun in parallel,
   * merges the results with DexScreener priority, and rewrites any
   * IPFS image URLs to use the Pinata gateway.
   * Returns null if neither source has data for this address.
   */
  async fetchToken(address: string): Promise<Token | null> {
    // Fire both requests simultaneously. Both methods handle their own errors
    // internally (try/catch → null), so Promise.all never rejects here.
    const [dex, pump] = await Promise.all([this.fetchFromDexScreener(address), this.fetchFromPumpFun(address)]);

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

      // Warn when DexScreener returns a non-profile twitter URL (e.g. community URL)
      // so we can monitor how often this happens in production logs.
      if (twitter && !isTwitterProfileUrl(twitter)) {
        this.logger.warn(`DexScreener returned non-profile twitter URL for ${address}: ${twitter}`);
      }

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
      this.logger.error(`DexScreener fetch failed for ${address}: ${message}`);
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
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    try {
      const res = await fetch(`${PUMPFUN_API}/${encodeURIComponent(address)}`, {
        headers: {
          Accept: 'application/json',
          Origin: 'https://pump.fun',
          'User-Agent': 'Mozilla/5.0 (compatible; Qualty/1.0)',
        },
        signal: controller.signal,
      });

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
          // Skip platform pages like x.com/i/communities/... — the extracted
          // segment (e.g. "i") is not a real handle, so leave twitter as ''.
          if (!NON_HANDLE_PATHS.has(handle.toLowerCase())) {
            twitter = `https://x.com/${handle}`;
          }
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
      this.logger.error(`pump.fun fetch failed for ${address}: ${message}`);
      return null;
      /* v8 ignore next 4 -- V8 tracks finally as a separate branch for exception vs normal entry */
    } finally {
      // Always clear the 5s abort timer — prevents handle leaks when fetch()
      // resolves (or rejects) before the timeout fires.
      clearTimeout(timeout);
    }
  }
}
