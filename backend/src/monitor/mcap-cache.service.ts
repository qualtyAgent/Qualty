import { Injectable } from '@nestjs/common';

import { ValkeyService } from '../infrastructure/valkey/valkey.service';

/** Cached market cap data for a single token. */
export interface CachedMcap {
  marketCapSol: number;
  marketCapUsd: number | null;
}

/** Valkey hash storing latest mcap per token address. */
const KEY_MCAP = 'monitor:mcap';

/** Manages the per-token market cap cache in Valkey. */
@Injectable()
export class McapCacheService {
  constructor(private readonly valkey: ValkeyService) {}

  /** Caches the latest mcap for a token. */
  async setMcap(address: string, marketCapSol: number, marketCapUsd: number | null): Promise<void> {
    await this.valkey.client.hset(KEY_MCAP, address, JSON.stringify({ marketCapSol, marketCapUsd }));
  }

  /** Reads cached mcap for a token. */
  async getMcap(address: string): Promise<CachedMcap | null> {
    const raw = await this.valkey.client.hget(KEY_MCAP, address);
    if (!raw) return null;

    try {
      return JSON.parse(raw) as CachedMcap;
    } catch {
      return null;
    }
  }

  /** Reads cached mcap for multiple tokens at once. */
  async getMcapBulk(addresses: string[]): Promise<Map<string, CachedMcap>> {
    if (addresses.length === 0) return new Map();

    const values = await this.valkey.client.hmget(KEY_MCAP, ...addresses);
    const result = new Map<string, CachedMcap>();

    for (let i = 0; i < addresses.length; i++) {
      const raw = values[i];
      if (!raw) continue;

      try {
        result.set(addresses[i], JSON.parse(raw));
      } catch {
        // skip malformed
      }
    }

    return result;
  }

  /** Removes cached mcap for a token (on eviction). */
  async removeMcap(address: string): Promise<void> {
    await this.valkey.client.hdel(KEY_MCAP, address);
  }

  /** Clears the entire mcap cache. Called on leader startup to remove orphaned entries from previous leader. */
  async clearMcapCache(): Promise<void> {
    await this.valkey.client.del(KEY_MCAP);
  }

  /** Returns a copy of each item with cached mcap data merged in. */
  async withMcap<T extends { address: string; marketCapSol?: number; marketCapUsd?: number }>(
    items: T[],
  ): Promise<T[]> {
    const addresses = items.map((i) => i.address);
    const mcapMap = await this.getMcapBulk(addresses);

    return items.map((item) => {
      const mcap = mcapMap.get(item.address);
      if (!mcap) return item;

      return {
        ...item,
        marketCapSol: mcap.marketCapSol,
        ...(mcap.marketCapUsd !== null && { marketCapUsd: mcap.marketCapUsd }),
      };
    });
  }
}
