import axios from 'axios';

import { TokenMetadataService } from '../../src/token/token-metadata.service';

// Helper to build a valid DexScreener API response with a single pair
const makeDexScreenerResponse = (overrides: Record<string, any> = {}) => [
  {
    baseToken: { address: 'addr123', name: 'TestToken', symbol: 'TEST' },
    liquidity: { usd: 50000 },
    url: 'https://dexscreener.com/solana/test',
    marketCap: 100000,
    fdv: 120000,
    info: {
      imageUrl: 'https://img.dexscreener.com/test.png',
      websites: [{ url: 'https://testtoken.com', label: 'Website' }],
      socials: [
        { url: 'https://x.com/testtoken', type: 'twitter' },
        { url: 'https://t.me/testtoken', type: 'telegram' },
      ],
    },
    ...overrides,
  },
];

// Helper to build a valid pump.fun API response
const makePumpFunResponse = (overrides: Record<string, any> = {}) => ({
  mint: 'addr123',
  name: 'PumpToken',
  symbol: 'PUMP',
  image_uri: 'ipfs://QmPumpImage123',
  usd_market_cap: 80000,
  website: 'https://pump-token.com',
  twitter: 'https://x.com/pumptoken',
  ...overrides,
});

jest.mock('axios');
const mockedAxios = jest.mocked(axios);

describe('TokenMetadataService', () => {
  let service: TokenMetadataService;

  beforeEach(() => {
    service = new TokenMetadataService();
    mockedAxios.get.mockReset();
  });

  // Suppress console.error from expected error paths
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ============================
  // fetchToken() — merge behavior
  // ============================

  describe('fetchToken()', () => {
    test('returns merged token when both APIs respond', async () => {
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 200, data: makeDexScreenerResponse() });
        }
        return Promise.resolve({ status: 200, data: makePumpFunResponse() });
      });

      const result = await service.fetchToken('addr123');

      expect(result).not.toBeNull();
      // DexScreener takes priority for name/symbol
      expect(result!.name).toBe('TestToken');
      expect(result!.symbol).toBe('TEST');
      expect(result!.liquidity).toBe(50000);
    });

    test('returns DexScreener-only token when pump.fun fails', async () => {
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 200, data: makeDexScreenerResponse() });
        }
        return Promise.resolve({ status: 404, data: null });
      });

      const result = await service.fetchToken('addr123');

      expect(result).not.toBeNull();
      expect(result!.name).toBe('TestToken');
    });

    test('returns pump.fun-only token when DexScreener fails', async () => {
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 404, data: null });
        }
        return Promise.resolve({ status: 200, data: makePumpFunResponse() });
      });

      const result = await service.fetchToken('addr123');

      expect(result).not.toBeNull();
      expect(result!.name).toBe('PumpToken');
    });

    test('returns null when both APIs fail', async () => {
      mockedAxios.get.mockResolvedValue({ status: 404, data: null });

      const result = await service.fetchToken('addr123');

      expect(result).toBeNull();
    });

    test('rewrites IPFS image URL to Pinata gateway', async () => {
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 404, data: null });
        }
        return Promise.resolve({ status: 200, data: makePumpFunResponse() });
      });

      const result = await service.fetchToken('addr123');

      // pump.fun's ipfs:// URL should be rewritten to Pinata
      expect(result!.image).toContain('mypinata.cloud');
    });

    test('clears image when sanitizeImageUrl returns null (non-http protocol)', async () => {
      // An image URL with a protocol that sanitizeImageUrl rejects (not http/https after rewrite)
      // triggers the ?? undefined branch on line 81
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 404, data: null });
        }
        return Promise.resolve({
          status: 200,
          data: makePumpFunResponse({ image_uri: 'ftp://invalid-protocol/image.png' }),
        });
      });

      const result = await service.fetchToken('addr123');

      expect(result).not.toBeNull();
      // sanitizeImageUrl('ftp://...') returns null → ?? undefined clears the field
      expect(result!.image).toBeUndefined();
    });

    test('falls back to pump.fun image when DexScreener image is missing', async () => {
      // DexScreener has no image (info section absent), pump.fun provides IPFS image
      const dexNoImage = makeDexScreenerResponse({ info: undefined });
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 200, data: dexNoImage });
        }
        return Promise.resolve({ status: 200, data: makePumpFunResponse() });
      });

      const result = await service.fetchToken('addr123');

      // pump.fun's IPFS image should be used (rewritten to Pinata)
      expect(result!.image).toContain('mypinata.cloud');
    });

    test('falls back to pump.fun marketCap when DexScreener marketCap is 0', async () => {
      // DexScreener returns 0 marketCap (falsy), pump.fun provides a real value
      const dexZeroMcap = makeDexScreenerResponse({ marketCap: 0, fdv: 0 });
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 200, data: dexZeroMcap });
        }
        return Promise.resolve({ status: 200, data: makePumpFunResponse() });
      });

      const result = await service.fetchToken('addr123');

      // dex.marketCap is 0 (falsy) → || picks pump.marketCap
      expect(result!.marketCap).toBe(80000);
    });

    test('falls back to pump.fun twitter when DexScreener returns community URL', async () => {
      // DexScreener has a community URL (x.com/i/communities/...) — not a profile
      const dexWithCommunityUrl = makeDexScreenerResponse({
        info: {
          imageUrl: 'https://img.test/a.png',
          websites: [],
          socials: [{ url: 'https://x.com/i/communities/1234567890', type: 'twitter' }],
        },
      });
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 200, data: dexWithCommunityUrl });
        }
        return Promise.resolve({ status: 200, data: makePumpFunResponse() });
      });

      const result = await service.fetchToken('addr123');

      // Community URL should be skipped → falls back to pump.fun's profile URL
      expect(result!.twitter).toBe('https://x.com/pumptoken');
    });

    test('twitter stays empty when both sources have non-profile URLs', async () => {
      // DexScreener has a community URL, pump.fun also has a community URL
      const dexWithCommunityUrl = makeDexScreenerResponse({
        info: {
          imageUrl: 'https://img.test/a.png',
          websites: [],
          socials: [{ url: 'https://x.com/i/communities/1234567890', type: 'twitter' }],
        },
      });
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 200, data: dexWithCommunityUrl });
        }
        return Promise.resolve({
          status: 200,
          data: makePumpFunResponse({ twitter: 'https://x.com/i/communities/9999' }),
        });
      });

      const result = await service.fetchToken('addr123');

      // Both sources have non-profile URLs → twitter should be empty string
      // (pump.fun normalization strips the community path to '')
      expect(result!.twitter).toBe('');
    });

    test('fills twitter from pump.fun when DexScreener has no socials', async () => {
      const dexWithoutSocials = makeDexScreenerResponse({ info: { imageUrl: 'https://img.test/a.png' } });
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 200, data: dexWithoutSocials });
        }
        return Promise.resolve({ status: 200, data: makePumpFunResponse() });
      });

      const result = await service.fetchToken('addr123');

      expect(result!.twitter).toBe('https://x.com/pumptoken');
    });
  });

  // ============================
  // DexScreener-specific behavior
  // ============================

  describe('DexScreener fetch', () => {
    test('returns null on invalid schema', async () => {
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          // Return data that doesn't match the schema (missing required fields)
          return Promise.resolve({ status: 200, data: [{ invalid: true }] });
        }
        return Promise.resolve({ status: 404, data: null });
      });

      const result = await service.fetchToken('addr123');

      expect(result).toBeNull();
    });

    test('picks pair with highest liquidity when multiple pairs exist', async () => {
      const pairs = [
        ...makeDexScreenerResponse({ liquidity: { usd: 1000 } }),
        ...makeDexScreenerResponse({
          liquidity: { usd: 99999 },
          baseToken: { address: 'addr123', name: 'HighLiq', symbol: 'HI' },
        }),
      ];
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 200, data: pairs });
        }
        return Promise.resolve({ status: 404, data: null });
      });

      const result = await service.fetchToken('addr123');

      expect(result!.name).toBe('HighLiq');
      expect(result!.liquidity).toBe(99999);
    });

    test('falls back to fdv when marketCap is null', async () => {
      const response = makeDexScreenerResponse({ marketCap: null, fdv: 75000 });
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 200, data: response });
        }
        return Promise.resolve({ status: 404, data: null });
      });

      const result = await service.fetchToken('addr123');

      expect(result!.marketCap).toBe(75000);
    });

    test('returns 0 marketCap when both marketCap and fdv are null', async () => {
      const response = makeDexScreenerResponse({ marketCap: null, fdv: null });
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 200, data: response });
        }
        return Promise.resolve({ status: 404, data: null });
      });

      const result = await service.fetchToken('addr123');

      expect(result!.marketCap).toBe(0);
    });

    test('handles missing info section gracefully', async () => {
      const response = makeDexScreenerResponse({ info: undefined });
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 200, data: response });
        }
        return Promise.resolve({ status: 404, data: null });
      });

      const result = await service.fetchToken('addr123');

      expect(result!.twitter).toBeUndefined();
      expect(result!.website).toBeUndefined();
      expect(result!.websites).toEqual([]);
    });

    test('returns null on network error', async () => {
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.reject(new Error('Network error'));
        }
        return Promise.resolve({ status: 404, data: null });
      });

      const result = await service.fetchToken('addr123');

      expect(result).toBeNull();
    });

    test('falls back to first website when none has "Website" label', async () => {
      const customInfo = {
        imageUrl: 'https://img.test/a.png',
        websites: [{ url: 'https://first.com', label: 'Homepage' }],
        socials: [],
      };
      const response = makeDexScreenerResponse({ info: customInfo });
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 200, data: response });
        }
        return Promise.resolve({ status: 404, data: null });
      });

      const result = await service.fetchToken('addr123');

      // No "Website" label → falls back to first entry's URL
      expect(result!.website).toBe('https://first.com');
    });

    test('picks pair with lower liquidity when it appears first in reduce', async () => {
      // Two pairs — the second has lower liquidity, so reduce keeps the first
      const pairs = [
        ...makeDexScreenerResponse({
          liquidity: { usd: 99999 },
          baseToken: { address: 'addr123', name: 'HighLiq', symbol: 'HI' },
        }),
        ...makeDexScreenerResponse({
          liquidity: { usd: 500 },
          baseToken: { address: 'addr123', name: 'LowLiq', symbol: 'LO' },
        }),
      ];
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 200, data: pairs });
        }
        return Promise.resolve({ status: 404, data: null });
      });

      const result = await service.fetchToken('addr123');

      // reduce should keep the pair with higher liquidity
      expect(result!.name).toBe('HighLiq');
    });

    test('handles non-Error exception (e.g. thrown string)', async () => {
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          // Simulate a non-Error exception (e.g. a thrown string or number).
          // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
          return Promise.reject('raw string error');
        }
        return Promise.resolve({ status: 404, data: null });
      });

      const result = await service.fetchToken('addr123');

      expect(result).toBeNull();
    });

    test('returns null for empty pairs array', async () => {
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 200, data: [] });
        }
        return Promise.resolve({ status: 404, data: null });
      });

      const result = await service.fetchToken('addr123');

      expect(result).toBeNull();
    });
  });

  // ============================
  // pump.fun-specific behavior
  // ============================

  describe('pump.fun fetch', () => {
    test('normalizes twitter handle from URL to clean x.com format', async () => {
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 404, data: null });
        }
        return Promise.resolve({
          status: 200,
          data: makePumpFunResponse({ twitter: 'https://twitter.com/mytoken' }),
        });
      });

      const result = await service.fetchToken('addr123');

      expect(result!.twitter).toBe('https://x.com/mytoken');
    });

    test('normalizes raw twitter handle into x.com URL', async () => {
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 404, data: null });
        }
        return Promise.resolve({
          status: 200,
          data: makePumpFunResponse({ twitter: 'just_a_handle' }),
        });
      });

      const result = await service.fetchToken('addr123');

      // Raw handles are now normalized to x.com URLs via extractTwitterHandle
      expect(result!.twitter).toBe('https://x.com/just_a_handle');
    });

    test('strips community URL during pump.fun normalization', async () => {
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 404, data: null });
        }
        return Promise.resolve({
          status: 200,
          data: makePumpFunResponse({ twitter: 'https://x.com/i/communities/1234567890' }),
        });
      });

      const result = await service.fetchToken('addr123');

      // Community URL's first segment "i" is in NON_HANDLE_PATHS → twitter stays empty
      expect(result!.twitter).toBe('');
    });

    test('handles empty twitter field', async () => {
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 404, data: null });
        }
        return Promise.resolve({
          status: 200,
          data: makePumpFunResponse({ twitter: '' }),
        });
      });

      const result = await service.fetchToken('addr123');

      expect(result!.twitter).toBe('');
    });

    test('builds websites array from single website field', async () => {
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 404, data: null });
        }
        return Promise.resolve({ status: 200, data: makePumpFunResponse() });
      });

      const result = await service.fetchToken('addr123');

      expect(result!.websites).toEqual([{ url: 'https://pump-token.com', label: 'Website' }]);
    });

    test('returns empty websites array when no website', async () => {
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 404, data: null });
        }
        return Promise.resolve({
          status: 200,
          data: makePumpFunResponse({ website: undefined }),
        });
      });

      const result = await service.fetchToken('addr123');

      expect(result!.websites).toEqual([]);
    });

    test('returns null on network error', async () => {
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 404, data: null });
        }
        return Promise.reject(new Error('pump.fun down'));
      });

      const result = await service.fetchToken('addr123');

      expect(result).toBeNull();
    });

    test('returns null on invalid schema', async () => {
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 404, data: null });
        }
        return Promise.resolve({ status: 200, data: { bad: 'data' } });
      });

      const result = await service.fetchToken('addr123');

      expect(result).toBeNull();
    });

    test('handles non-Error exception (e.g. thrown string)', async () => {
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.includes('dexscreener')) {
          return Promise.resolve({ status: 404, data: null });
        }
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        return Promise.reject(42);
      });

      const result = await service.fetchToken('addr123');

      expect(result).toBeNull();
    });
  });

  // ============================
  // fetchFromIpfs() — IPFS metadata for newly created tokens
  // ============================

  describe('fetchFromIpfs()', () => {
    const validMetadata = {
      name: 'NewToken',
      symbol: 'NEW',
      twitter: '@newtoken',
      website: 'https://new.com',
      image: 'ipfs://QmImg',
    };

    test('returns parsed metadata from IPFS gateway', async () => {
      mockedAxios.get.mockResolvedValueOnce({ data: validMetadata });

      const result = await service.fetchFromIpfs('ipfs://QmTest123');

      expect(result).toEqual(validMetadata);
      expect(mockedAxios.get).toHaveBeenCalledWith(
        expect.stringContaining('QmTest123'),
        expect.objectContaining({ timeout: 6000 }),
      );
    });

    test('races multiple gateways for IPFS URIs', async () => {
      mockedAxios.get.mockResolvedValue({ data: validMetadata });

      await service.fetchFromIpfs('ipfs://QmTest123');

      // Should hit all 3 gateways (Pinata, ipfs.io, Cloudflare)
      expect(mockedAxios.get).toHaveBeenCalledTimes(3);
    });

    test('fetches directly for HTTP URIs (no gateway expansion)', async () => {
      mockedAxios.get.mockResolvedValueOnce({ data: validMetadata });

      await service.fetchFromIpfs('https://example.com/metadata.json');

      expect(mockedAxios.get).toHaveBeenCalledTimes(1);
      expect(mockedAxios.get).toHaveBeenCalledWith('https://example.com/metadata.json', expect.any(Object));
    });

    test('returns null for empty URI', async () => {
      const result = await service.fetchFromIpfs('');

      expect(result).toBeNull();
      expect(mockedAxios.get).not.toHaveBeenCalled();
    });

    test('returns null when all gateways fail', async () => {
      mockedAxios.get.mockRejectedValue(new Error('timeout'));

      const result = await service.fetchFromIpfs('ipfs://QmTest123');

      expect(result).toBeNull();
    });

    test('returns null when response fails Zod validation', async () => {
      mockedAxios.get.mockResolvedValue({ data: 'not an object' });

      const result = await service.fetchFromIpfs('ipfs://QmTest123');

      expect(result).toBeNull();
    });

    test('defaults missing fields to empty strings / null', async () => {
      mockedAxios.get.mockResolvedValueOnce({ data: {} });

      const result = await service.fetchFromIpfs('ipfs://QmTest123');

      expect(result).toEqual({ name: '', symbol: '', twitter: '', website: '', image: null });
    });

    test('succeeds if at least one gateway responds', async () => {
      mockedAxios.get
        .mockRejectedValueOnce(new Error('gateway 1 down'))
        .mockRejectedValueOnce(new Error('gateway 2 down'))
        .mockResolvedValueOnce({ data: validMetadata });

      const result = await service.fetchFromIpfs('ipfs://QmTest123');

      expect(result).toEqual(validMetadata);
    });
  });
});
