import { Injectable } from '@nestjs/common';

import { DexScreenerPair, DexScreenerResponseSchema } from '../types/dexscreener';
import { PumpFunCoinSchema } from '../types/pumpfun';
import { Token } from '../types/token';

const DEXSCREENER_API = 'https://api.dexscreener.com/tokens/v1';
const PUMPFUN_API = 'https://frontend-api-v3.pump.fun/coins-v2';

@Injectable()
export class TokenMetadataService {
  async fetchFromDexScreener(address: string): Promise<Token | null> {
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
      const mainWebsite = websites.find((w) => w.label === 'Website')?.url || websites[0]?.url || '';
      const twitter = socials.find((s) => s.type === 'twitter')?.url || '';
      const telegram = socials.find((s) => s.type === 'telegram')?.url || '';

      return {
        address: pair.baseToken.address,
        name: pair.baseToken.name,
        symbol: pair.baseToken.symbol,
        image: pair.info?.imageUrl ?? '',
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
      // so the caller can fall back to the next data source (pump.fun).
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[API] DexScreener fetch failed for ${address}: ${message}`);
      return null;
    }
  }

  async fetchFromPumpFun(address: string): Promise<Token | null> {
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
        website: data.website ?? '',
        websites: data.website ? [{ url: data.website, label: 'Website' }] : [],
        twitter,
        telegram: '',
        marketCap: data.usd_market_cap,
        liquidity: 0,
        dexUrl: '',
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[API] pump.fun fetch failed for ${address}: ${message}`);
      return null;
    }
  }
}
