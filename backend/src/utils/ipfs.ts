/**
 * IPFS URL parsing and gateway rewriting utilities.
 *
 * pump.fun tokens commonly store images as IPFS URLs (`ipfs://Qm...`) or
 * behind third-party gateways (`https://cf-ipfs.com/ipfs/Qm...`). These
 * helpers extract the content path and rewrite to reliable gateways.
 */

/** Ordered list of IPFS gateways to try when fetching content. */
export const IPFS_GATEWAYS = [
  'https://pump.mypinata.cloud/ipfs/',
  'https://ipfs.io/ipfs/',
  'https://cloudflare-ipfs.com/ipfs/',
];

/**
 * Matches bare IPFS CIDs without any protocol or gateway prefix.
 * - CIDv0: base58btc, starts with `Qm`, 46 characters
 * - CIDv1: base32lower, starts with `baf` (e.g. `bafybei...`, `bafkrei...`)
 */
const BARE_CID_REGEX = /^(Qm[1-9A-HJ-NP-Za-km-z]{44,}|baf[a-z2-7]{50,})$/;

/**
 * Extract the IPFS content path from a URL. Returns null if the URL isn't IPFS.
 *
 * Handles three formats:
 * - `QmAbc123...` or `bafybei...` — bare CID (no prefix)
 * - `ipfs://QmAbc123...` — bare IPFS protocol
 * - `https://gateway.io/ipfs/QmAbc123...` — gateway-wrapped URL
 *
 * @example extractIpfsPath("bafkreid7jbs...") // "bafkreid7jbs..."
 * @example extractIpfsPath("ipfs://QmAbc123") // "QmAbc123"
 * @example extractIpfsPath("https://cf-ipfs.com/ipfs/QmAbc?w=200") // "QmAbc?w=200"
 * @example extractIpfsPath("https://cdn.dexscreener.com/img.png") // null
 */
export const extractIpfsPath = (url: string): string | null => {
  // Handle bare CIDs (no protocol or gateway prefix)
  if (BARE_CID_REGEX.test(url)) return url;

  // Handle the ipfs:// protocol scheme
  const protocolMatch = url.match(/^ipfs:\/\/(.+)$/i);
  if (protocolMatch?.[1]) {
    // Some URLs double-prefix: ipfs://ipfs/Qm... — strip redundant prefix
    return protocolMatch[1].replace(/^ipfs\//i, '');
  }

  // Handle IPFS gateway URLs like https://gateway.io/ipfs/Qm...
  try {
    const parsed = new URL(url);

    const pathMatch = parsed.pathname.match(/\/ipfs\/(.+)$/i);
    if (!pathMatch?.[1]) return null;

    // URL.search is always a string (empty string when no query params)
    return `${pathMatch[1]}${parsed.search}`;
  } catch {
    return null;
  }
};

/**
 * Rewrite an IPFS URL to use the primary gateway (Pinata).
 * Non-IPFS URLs are returned unchanged.
 *
 * @example rewriteIpfsUrl("ipfs://QmAbc123") // "https://pump.mypinata.cloud/ipfs/QmAbc123"
 * @example rewriteIpfsUrl("https://cdn.example.com/img.png") // "https://cdn.example.com/img.png"
 */
export const rewriteIpfsUrl = (url: string): string => {
  const ipfsPath = extractIpfsPath(url);
  if (!ipfsPath) return url;

  return `${IPFS_GATEWAYS[0]}${ipfsPath}`;
};

/**
 * Rewrite IPFS URLs to the primary gateway, then validate the result is a
 * proper HTTP(S) URL. Returns `null` for strings that can't be turned into
 * valid image URLs (e.g. bare filenames like `hash.webp`).
 *
 * @example sanitizeImageUrl("bafkreid7jbs...") // "https://pump.mypinata.cloud/ipfs/bafkreid7jbs..."
 * @example sanitizeImageUrl("https://cdn.example.com/img.png") // "https://cdn.example.com/img.png"
 * @example sanitizeImageUrl("abc123.webp") // null
 */
export const sanitizeImageUrl = (url: string): string | null => {
  const rewritten = rewriteIpfsUrl(url);
  try {
    const parsed = new URL(rewritten);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? rewritten : null;
  } catch {
    return null;
  }
};
