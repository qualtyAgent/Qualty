import { Injectable } from '@nestjs/common';

import { Token } from '../types/token';

const DEXSCREENER_API = 'https://api.dexscreener.com/tokens/v1';
const PUMPFUN_API = 'https://frontend-api-v3.pump.fun/coins-v2';

@Injectable()
export class TokenMetadataService {
  async fetchFromDexScreener(address: string): Promise<Token | null> {
    const res = await fetch(`${DEXSCREENER_API}/solana/${encodeURIComponent(address)}`);
    if (!res.ok) return null;

    const pairs = (await res.json()) as any[];
    if (!Array.isArray(pairs) || pairs.length === 0) return null;

    const pair = pairs.reduce((best, p) => ((p.liquidity?.usd || 0) > (best.liquidity?.usd || 0) ? p : best));
    if (!pair.baseToken) return null;

    const info = pair.info || {};
    const websites: { url: string; label: string }[] = info.websites || [];
    const socials: { url: string; type: string }[] = info.socials || [];

    const mainWebsite = websites.find((w: any) => w.label === 'Website')?.url || websites[0]?.url || '';
    const twitter = socials.find((s: any) => s.type === 'twitter')?.url || '';
    const telegram = socials.find((s: any) => s.type === 'telegram')?.url || '';

    return {
      address: pair.baseToken.address,
      name: pair.baseToken.name || 'Unknown',
      symbol: pair.baseToken.symbol || '???',
      image: info.imageUrl || '',
      website: mainWebsite,
      websites,
      twitter,
      telegram,
      marketCap: pair.marketCap || pair.fdv || 0,
      liquidity: pair.liquidity?.usd || 0,
      dexUrl: pair.url || '',
    };
  }

  async fetchFromPumpFun(address: string): Promise<Token | null> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);

      const res = await fetch(`${PUMPFUN_API}/${encodeURIComponent(address)}`, {
        headers: {
          Accept: 'application/json',
          Origin: 'https://pump.fun',
          'User-Agent': 'Mozilla/5.0 (compatible; LarpScan/1.0)',
        },
        signal: controller.signal,
      });

      clearTimeout(timeout);
      if (!res.ok) return null;

      const data = (await res.json()) as any;
      if (!data || !data.mint) return null;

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
        name: data.name || 'Unknown',
        symbol: data.symbol || '???',
        image: data.image_uri || '',
        website: data.website || '',
        websites: data.website ? [{ url: data.website, label: 'Website' }] : [],
        twitter,
        telegram: '',
        marketCap: data.usd_market_cap || 0,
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
