import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';

import { IpfsTokenMetadata } from '../types/monitor';
import { extractIpfsPath, IPFS_GATEWAYS } from '../utils/ipfs';

/** Timeout in ms for the overall gateway race. */
const RACE_TIMEOUT_MS = 6000;

/**
 * Fetches token metadata JSON from IPFS URIs.
 *
 * pump.fun tokens store their metadata (name, symbol, twitter, website, image)
 * as JSON on IPFS. This service resolves the IPFS content hash to gateway
 * URLs and **races all gateways in parallel** — the first successful response
 * wins (typically resolves in 1-2s).
 *
 * Non-IPFS URIs (e.g. direct HTTP URLs) are fetched directly.
 */
@Injectable()
export class IpfsMetadataService {
  private readonly logger = new Logger(IpfsMetadataService.name);

  /**
   * Fetches and parses token metadata from an IPFS or HTTP URI.
   *
   * @returns Parsed metadata or `null` if all gateways fail or the JSON is invalid.
   */
  async fetchMetadata(uri: string): Promise<IpfsTokenMetadata | null> {
    if (!uri) return null;

    const urls = this.buildUrls(uri);

    try {
      const metadata = await Promise.any(urls.map((url) => this.fetchFromGateway(url)));
      return metadata;
    } catch {
      return null;
    }
  }

  /** Fetches metadata from a single gateway URL. Rejects on failure so `Promise.any` skips it. */
  private async fetchFromGateway(url: string): Promise<IpfsTokenMetadata> {
    const response = await axios.get(url, {
      timeout: RACE_TIMEOUT_MS,
      headers: { Accept: '*/*' },
    });

    const data = response.data as Record<string, unknown>;
    if (!data || typeof data !== 'object') {
      throw new Error('Invalid response');
    }

    return {
      name: typeof data.name === 'string' ? data.name : '',
      symbol: typeof data.symbol === 'string' ? data.symbol : '',
      twitter: typeof data.twitter === 'string' ? data.twitter : '',
      website: typeof data.website === 'string' ? data.website : '',
      image: typeof data.image === 'string' ? data.image : null,
    };
  }

  /** Converts an IPFS URI into a list of gateway URLs to race. */
  private buildUrls(uri: string): string[] {
    const ipfsPath = extractIpfsPath(uri);
    if (ipfsPath) {
      return IPFS_GATEWAYS.map((gw) => `${gw}${ipfsPath}`);
    }
    return [uri];
  }
}
