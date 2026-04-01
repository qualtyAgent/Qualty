import { McapCacheService } from '../../src/monitor-infrastructure/mcap-cache.service';

const createMockClient = () => ({
  hset: jest.fn().mockResolvedValue(1),
  hget: jest.fn().mockResolvedValue(null),
  hmget: jest.fn().mockResolvedValue([]),
  hdel: jest.fn().mockResolvedValue(1),
  del: jest.fn().mockResolvedValue(1),
});

const createMocks = () => {
  const mockClient = createMockClient();

  const valkey = {
    client: mockClient,
  };

  const service = new McapCacheService(valkey as any);

  return { service, valkey, mockClient };
};

describe('McapCacheService', () => {
  describe('setMcap', () => {
    it('stores JSON in hash', async () => {
      const { service, mockClient } = createMocks();

      await service.setMcap('addr1', 100, 14000);

      expect(mockClient.hset).toHaveBeenCalledWith(
        'monitor:mcap',
        'addr1',
        JSON.stringify({ marketCapSol: 100, marketCapUsd: 14000 }),
      );
    });
  });

  describe('getMcap', () => {
    it('returns parsed value', async () => {
      const { service, mockClient } = createMocks();
      mockClient.hget.mockResolvedValue(JSON.stringify({ marketCapSol: 100, marketCapUsd: 14000 }));

      const result = await service.getMcap('addr1');

      expect(result).toEqual({ marketCapSol: 100, marketCapUsd: 14000 });
    });

    it('returns null when key missing', async () => {
      const { service, mockClient } = createMocks();
      mockClient.hget.mockResolvedValue(null);

      const result = await service.getMcap('addr1');

      expect(result).toBeNull();
    });

    it('returns null on malformed JSON', async () => {
      const { service, mockClient } = createMocks();
      mockClient.hget.mockResolvedValue('not-json{{{');

      const result = await service.getMcap('addr1');

      expect(result).toBeNull();
    });
  });

  describe('getMcapBulk', () => {
    it('returns map of parsed values', async () => {
      const { service, mockClient } = createMocks();
      mockClient.hmget.mockResolvedValue([
        JSON.stringify({ marketCapSol: 100, marketCapUsd: 14000 }),
        null,
        JSON.stringify({ marketCapSol: 200, marketCapUsd: 28000 }),
      ]);

      const result = await service.getMcapBulk(['a', 'b', 'c']);

      expect(result.size).toBe(2);
      expect(result.get('a')).toEqual({ marketCapSol: 100, marketCapUsd: 14000 });
      expect(result.get('c')).toEqual({ marketCapSol: 200, marketCapUsd: 28000 });
    });

    it('returns empty map for empty input', async () => {
      const { service } = createMocks();

      const result = await service.getMcapBulk([]);

      expect(result.size).toBe(0);
    });

    it('skips malformed entries', async () => {
      const { service, mockClient } = createMocks();
      mockClient.hmget.mockResolvedValue(['not-json{{{']);

      const result = await service.getMcapBulk(['a']);

      expect(result.size).toBe(0);
    });
  });

  describe('removeMcap', () => {
    it('deletes hash field', async () => {
      const { service, mockClient } = createMocks();

      await service.removeMcap('addr1');

      expect(mockClient.hdel).toHaveBeenCalledWith('monitor:mcap', 'addr1');
    });
  });

  describe('clearMcapCache', () => {
    it('deletes entire hash', async () => {
      const { service, mockClient } = createMocks();

      await service.clearMcapCache();

      expect(mockClient.del).toHaveBeenCalledWith('monitor:mcap');
    });
  });

  describe('withMcap', () => {
    it('returns items with mcap data merged', async () => {
      const { service, mockClient } = createMocks();
      mockClient.hmget.mockResolvedValue([JSON.stringify({ marketCapSol: 100, marketCapUsd: 14000 })]);

      const items = [{ address: 'addr1' }] as { address: string; marketCapSol?: number; marketCapUsd?: number }[];
      const result = await service.withMcap(items);

      expect(result[0].marketCapSol).toBe(100);
      expect(result[0].marketCapUsd).toBe(14000);
      // Original not mutated
      expect(items[0].marketCapSol).toBeUndefined();
    });

    it('returns original items when no mcap data', async () => {
      const { service, mockClient } = createMocks();
      mockClient.hmget.mockResolvedValue([null]);

      const items = [{ address: 'addr1' }] as { address: string; marketCapSol?: number; marketCapUsd?: number }[];
      const result = await service.withMcap(items);

      expect(result[0].marketCapSol).toBeUndefined();
      expect(result[0].marketCapUsd).toBeUndefined();
    });

    it('omits marketCapUsd when null', async () => {
      const { service, mockClient } = createMocks();
      mockClient.hmget.mockResolvedValue([JSON.stringify({ marketCapSol: 100, marketCapUsd: null })]);

      const items = [{ address: 'addr1' }] as { address: string; marketCapSol?: number; marketCapUsd?: number }[];
      const result = await service.withMcap(items);

      expect(result[0].marketCapSol).toBe(100);
      expect(result[0].marketCapUsd).toBeUndefined();
    });
  });
});
