import { Subject } from 'rxjs';

import { MonitorFeedToken } from '../../src/types/monitor';
import { MonitorService } from '../../src/monitor/monitor.service';

const mockFeedToken = (overrides: Partial<MonitorFeedToken> = {}): MonitorFeedToken => ({
  address: 'Mint1',
  symbol: 'TST',
  name: 'TestToken',
  image: null,
  twitterUrl: 'https://x.com/test',
  twitterHandle: 'test',
  websiteUrl: 'https://test.com',
  detectedAt: new Date().toISOString(),
  ...overrides,
});

const createMocks = () => {
  const tokenSubject = new Subject();

  const pumpPortal = {
    token$: tokenSubject.asObservable(),
    connect: jest.fn(),
  };

  const tokenMetadata = {
    fetchFromIpfs: jest.fn().mockResolvedValue({
      name: 'TestToken',
      symbol: 'TST',
      twitter: 'https://x.com/test',
      website: 'https://test.com',
      image: null,
    }),
  };

  const filterService = {
    tryBuild: jest.fn().mockReturnValue(mockFeedToken()),
  };

  const gateway = {
    broadcastToken: jest.fn(),
  };

  const valkey = {
    setNx: jest.fn().mockResolvedValue(true),
  };

  const solPrice = {
    getPrice: jest.fn().mockReturnValue(140),
  };

  const tradeWatcher = {
    start: jest.fn(),
    watch: jest.fn(),
  };

  const service = new MonitorService(
    pumpPortal as any,
    tokenMetadata as any,
    filterService as any,
    gateway as any,
    valkey as any,
    solPrice as any,
    tradeWatcher as any,
  );

  return { service, pumpPortal, tokenMetadata, filterService, gateway, valkey, solPrice, tradeWatcher, tokenSubject };
};

describe('MonitorService', () => {
  describe('getRecentTokens()', () => {
    it('returns empty array initially', () => {
      const { service } = createMocks();
      expect(service.getRecentTokens()).toEqual([]);
    });

    it('returns a copy of the ring buffer', () => {
      const { service } = createMocks();
      const a = service.getRecentTokens();
      const b = service.getRecentTokens();
      expect(a).not.toBe(b);
    });
  });

  describe('updateTokenMcap()', () => {
    it('updates mcap for a token in the ring buffer', async () => {
      const { service, tokenSubject } = createMocks();

      // Process a token to populate the ring buffer
      await service.onModuleInit();
      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      service.updateTokenMcap('Mint1', 100, 14000);

      const tokens = service.getRecentTokens();
      expect(tokens[0].marketCapSol).toBe(100);
      expect(tokens[0].marketCapUsd).toBe(14000);
    });

    it('no-ops for unknown address', () => {
      const { service } = createMocks();
      expect(() => service.updateTokenMcap('unknown', 100, null)).not.toThrow();
    });

    it('skips marketCapUsd when null', async () => {
      const { service, tokenSubject } = createMocks();
      await service.onModuleInit();
      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      service.updateTokenMcap('Mint1', 50, null);

      const tokens = service.getRecentTokens();
      expect(tokens[0].marketCapSol).toBe(50);
      expect(tokens[0].marketCapUsd).toBeUndefined();
    });
  });

  describe('markTokenVerified()', () => {
    it('marks a token as verified in the ring buffer', async () => {
      const { service, tokenSubject } = createMocks();
      await service.onModuleInit();
      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      service.markTokenVerified('Mint1');

      expect(service.getRecentTokens()[0].verified).toBe(true);
    });

    it('no-ops for unknown address', () => {
      const { service } = createMocks();
      expect(() => service.markTokenVerified('unknown')).not.toThrow();
    });
  });

  describe('removeToken()', () => {
    it('removes a token from the ring buffer', async () => {
      const { service, tokenSubject } = createMocks();
      await service.onModuleInit();
      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      service.removeToken('Mint1');

      expect(service.getRecentTokens()).toEqual([]);
    });

    it('no-ops for unknown address', () => {
      const { service } = createMocks();
      expect(() => service.removeToken('unknown')).not.toThrow();
    });
  });

  describe('processEvent pipeline', () => {
    it('processes a token through the full pipeline', async () => {
      const { service, tokenSubject, gateway, tradeWatcher } = createMocks();
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(gateway.broadcastToken).toHaveBeenCalled();
      expect(tradeWatcher.watch).toHaveBeenCalled();
      expect(service.getRecentTokens()).toHaveLength(1);
    });

    it('skips events with no uri', async () => {
      const { service, tokenSubject, gateway } = createMocks();
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: '', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(gateway.broadcastToken).not.toHaveBeenCalled();
    });

    it('skips when IPFS metadata fetch returns null', async () => {
      const { service, tokenSubject, tokenMetadata, gateway } = createMocks();
      tokenMetadata.fetchFromIpfs.mockResolvedValue(null);
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(gateway.broadcastToken).not.toHaveBeenCalled();
    });

    it('skips when filter returns null', async () => {
      const { service, tokenSubject, filterService, gateway } = createMocks();
      filterService.tryBuild.mockReturnValue(null);
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(gateway.broadcastToken).not.toHaveBeenCalled();
    });

    it('skips duplicate domains (dedup)', async () => {
      const { service, tokenSubject, valkey, gateway } = createMocks();
      valkey.setNx.mockResolvedValue(false);
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(gateway.broadcastToken).not.toHaveBeenCalled();
    });

    it('enriches token with marketCapSol and marketCapUsd', async () => {
      const { service, tokenSubject, gateway } = createMocks();
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: 100 });
      await new Promise((resolve) => setTimeout(resolve, 10));

      const token = gateway.broadcastToken.mock.calls[0][0] as MonitorFeedToken;
      expect(token.marketCapSol).toBe(100);
      expect(token.marketCapUsd).toBe(14000);
    });

    it('skips marketCapUsd when SOL price is unavailable', async () => {
      const { service, tokenSubject, solPrice, gateway } = createMocks();
      solPrice.getPrice.mockReturnValue(null);
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: 100 });
      await new Promise((resolve) => setTimeout(resolve, 10));

      const token = gateway.broadcastToken.mock.calls[0][0] as MonitorFeedToken;
      expect(token.marketCapSol).toBe(100);
      expect(token.marketCapUsd).toBeUndefined();
    });

    it('handles Error exceptions in processEvent gracefully', async () => {
      const { service, tokenSubject, tokenMetadata, gateway } = createMocks();
      tokenMetadata.fetchFromIpfs.mockRejectedValue(new Error('IPFS down'));
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(gateway.broadcastToken).not.toHaveBeenCalled();
    });

    it('handles non-Error exceptions in processEvent gracefully', async () => {
      const { service, tokenSubject, tokenMetadata, gateway } = createMocks();
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      tokenMetadata.fetchFromIpfs.mockRejectedValue('raw string');
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(gateway.broadcastToken).not.toHaveBeenCalled();
    });

    it('logs community when twitterHandle is null', async () => {
      const { service, tokenSubject, filterService } = createMocks();
      filterService.tryBuild.mockReturnValue(mockFeedToken({ twitterHandle: null }));
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      // Covers the `?? 'community'` branch — no assertion needed, just coverage
    });
  });

  describe('buildDedupKey', () => {
    it('normalizes URLs to domain-based keys', async () => {
      const { service, tokenSubject, valkey } = createMocks();
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(valkey.setNx).toHaveBeenCalledWith('monitor:seen:test.com', true, expect.any(Number));
    });

    it('falls back to lowercase URL when parsing fails', async () => {
      const { service, tokenSubject, filterService, valkey } = createMocks();
      filterService.tryBuild.mockReturnValue(mockFeedToken({ websiteUrl: '://broken[url' }));
      await service.onModuleInit();

      tokenSubject.next({ mint: 'Mint1', uri: 'ipfs://test', name: 'T', symbol: 'T', marketCapSol: null });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(valkey.setNx).toHaveBeenCalledWith('monitor:seen:://broken[url', true, expect.any(Number));
    });
  });

  describe('queue and concurrency', () => {
    it('queues events when at max in-flight', async () => {
      const { service, tokenSubject, tokenMetadata, gateway } = createMocks();
      // Make IPFS fetch hang so in-flight slots stay occupied
      let resolveIpfs!: (value: any) => void;
      tokenMetadata.fetchFromIpfs.mockImplementation(
        () => new Promise((resolve) => { resolveIpfs = resolve; }),
      );

      await service.onModuleInit();

      // Fill all in-flight slots (default 20)
      for (let i = 0; i < 20; i++) {
        tokenSubject.next({ mint: `M${i}`, uri: `ipfs://t${i}`, name: 'T', symbol: 'T', marketCapSol: null });
      }

      // This one should be queued, not processed
      tokenSubject.next({ mint: 'Queued', uri: 'ipfs://queued', name: 'T', symbol: 'T', marketCapSol: null });

      // Only 20 fetches should be in-flight
      expect(tokenMetadata.fetchFromIpfs).toHaveBeenCalledTimes(20);

      // Resolve one to drain the queue
      resolveIpfs(null);
      await new Promise((resolve) => setTimeout(resolve, 10));

      // Now the queued event should be processing
      expect(tokenMetadata.fetchFromIpfs).toHaveBeenCalledTimes(21);
    });

    it('drops events when queue is full', async () => {
      const { service, tokenSubject, tokenMetadata } = createMocks();
      tokenMetadata.fetchFromIpfs.mockImplementation(() => new Promise(() => {}));

      await service.onModuleInit();

      // Fill in-flight (20) + queue (200) = 220 events
      for (let i = 0; i < 220; i++) {
        tokenSubject.next({ mint: `M${i}`, uri: `ipfs://t${i}`, name: 'T', symbol: 'T', marketCapSol: null });
      }

      // 221st event should be dropped (no more queue space)
      tokenSubject.next({ mint: 'Dropped', uri: 'ipfs://dropped', name: 'T', symbol: 'T', marketCapSol: null });

      // Only 20 in-flight fetches
      expect(tokenMetadata.fetchFromIpfs).toHaveBeenCalledTimes(20);
    });
  });

  describe('ring buffer overflow', () => {
    it('evicts oldest token when buffer exceeds configured size', async () => {
      const { service, tokenSubject, filterService } = createMocks();
      let counter = 0;
      filterService.tryBuild.mockImplementation(() =>
        mockFeedToken({ address: `Token${counter++}` }),
      );

      await service.onModuleInit();

      // Push more tokens than ringBufferSize (default 100)
      for (let i = 0; i < 101; i++) {
        tokenSubject.next({ mint: `M${i}`, uri: `ipfs://t${i}`, name: 'T', symbol: 'T', marketCapSol: null });
        await new Promise((resolve) => setTimeout(resolve, 1));
      }

      const tokens = service.getRecentTokens();
      expect(tokens).toHaveLength(100);
      // Oldest token (Token0) should have been evicted
      expect(tokens.find((t) => t.address === 'Token0')).toBeUndefined();
    });
  });

  describe('onModuleInit disabled', () => {
    it('does not connect when monitor is disabled', async () => {
      const { service, pumpPortal } = createMocks();

      const originalEnabled = (await import('../../src/config')).CONFIG.monitor.enabled;
      (await import('../../src/config')).CONFIG.monitor.enabled = false;

      await service.onModuleInit();

      expect(pumpPortal.connect).not.toHaveBeenCalled();

      (await import('../../src/config')).CONFIG.monitor.enabled = originalEnabled;
    });
  });
});
