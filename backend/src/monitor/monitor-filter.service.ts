import { Injectable } from '@nestjs/common';

import { IpfsTokenMetadata, MonitorFeedToken, PumpPortalEvent } from '../types/monitor';
import { isCustomWebsite } from '../utils/domain';
import { rewriteIpfsUrl } from '../utils/ipfs';
import { extractTwitterHandle } from '../utils/twitter';

/** Regex to detect X community URLs (e.g. `x.com/i/communities/123`). */
const X_COMMUNITY_REGEX = /(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/i\/communities\/\d+/i;

/** Returns true if the string starts with `http://` or `https://`. */
const hasProtocol = (url: string): boolean => url.startsWith('https://') || url.startsWith('http://');

/**
 * Deterministic filter for the monitor feed.
 *
 * A token passes when it has BOTH:
 * 1. A non-empty Twitter/X presence (profile URL or community URL)
 * 2. A custom project website (not social, aggregator, builder, etc.)
 *
 * Tokens that pass are enriched into {@link MonitorFeedToken} objects.
 */
@Injectable()
export class MonitorFilterService {
  /**
   * Tries to build a {@link MonitorFeedToken} from a raw event + IPFS metadata.
   *
   * @returns A fully-formed feed token if it qualifies (has twitter + custom website),
   *          or `null` if it should be discarded.
   */
  tryBuild(event: PumpPortalEvent, metadata: IpfsTokenMetadata): MonitorFeedToken | null {
    const rawTwitter = metadata.twitter.trim();
    if (!rawTwitter) return null;

    const rawWebsite = metadata.website;
    if (!isCustomWebsite(rawWebsite)) return null;

    // Extract handle from profile URL or bare handle string.
    // Community URLs (x.com/i/communities/123) return null from extractTwitterHandle.
    const twitterHandle = extractTwitterHandle(rawTwitter);

    // Build the full Twitter URL:
    // - Profile: reconstruct from extracted handle
    // - Community: use the raw URL as-is
    // - Neither: null (should not happen since we checked rawTwitter is non-empty)
    let twitterUrl: string | null;
    if (twitterHandle) {
      twitterUrl = `https://x.com/${twitterHandle}`;
    } else if (X_COMMUNITY_REGEX.test(rawTwitter)) {
      // Community link — no handle extractable, but URL is valid
      twitterUrl = hasProtocol(rawTwitter) ? rawTwitter : `https://${rawTwitter}`;
    } else {
      // Unrecognized X/Twitter format — still pass through if non-empty
      twitterUrl = hasProtocol(rawTwitter) ? rawTwitter : null;
    }

    const name = event.name || metadata.name || 'Unknown';
    const symbol = event.symbol || metadata.symbol || '???';
    const image = metadata.image ? rewriteIpfsUrl(metadata.image) : null;
    const websiteUrl = hasProtocol(rawWebsite) ? rawWebsite : `https://${rawWebsite}`;

    return {
      address: event.mint,
      symbol,
      name,
      image,
      twitterUrl,
      twitterHandle,
      websiteUrl,
      detectedAt: new Date().toISOString(),
    };
  }
}
