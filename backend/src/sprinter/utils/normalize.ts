/**
 * URL and handle normalization helpers for the Sprinter module.
 * Used to compare URLs and social handles consistently across
 * different formats found on websites.
 */

/**
 * Normalizes a URL for deduplication: lowercases, strips trailing slash,
 * removes hash fragments, and removes common tracking query params.
 *
 * @example
 * ```ts
 * normalizeUrl('https://example.com/About/#team')  // 'https://example.com/about'
 * normalizeUrl('https://example.com/page/')         // 'https://example.com/page'
 * ```
 */
export const normalizeUrl = (raw: string): string => {
  try {
    const url = new URL(raw);
    // Lowercase host (already done by URL constructor) + pathname
    url.pathname = url.pathname.toLowerCase().replace(/\/+$/, '');
    // Remove hash fragment entirely — anchor links are same-page
    url.hash = '';
    // Remove tracking params that don't change content
    url.searchParams.delete('utm_source');
    url.searchParams.delete('utm_medium');
    url.searchParams.delete('utm_campaign');
    url.searchParams.delete('ref');
    return url.toString().replace(/\/+$/, '');
  } catch {
    return raw.toLowerCase().replace(/\/+$/, '');
  }
};

/**
 * Normalizes a URL for crawl deduplication, preserving hash fragments.
 *
 * Hash-routed SPAs (React Router hash mode, docs pages, etc.) render
 * completely different content for different hash values. Stripping hashes
 * would make `/docs#intro` and `/docs#token` look like the same page,
 * causing the crawler to skip content-bearing hash routes.
 *
 * @example
 * ```ts
 * normalizeCrawlUrl('https://example.com/docs#Token')  // 'https://example.com/docs#token'
 * normalizeCrawlUrl('https://example.com/page/')        // 'https://example.com/page'
 * ```
 */
export const normalizeCrawlUrl = (raw: string): string => {
  try {
    const url = new URL(raw);
    url.pathname = url.pathname.toLowerCase().replace(/\/+$/, '');
    // Lowercase the hash but keep it — different hashes = different SPA content
    url.hash = url.hash.toLowerCase();
    url.searchParams.delete('utm_source');
    url.searchParams.delete('utm_medium');
    url.searchParams.delete('utm_campaign');
    url.searchParams.delete('ref');
    return url.toString().replace(/\/+$/, '');
  } catch {
    return raw.toLowerCase().replace(/\/+$/, '');
  }
};

/**
 * Checks whether a URL points to an internal page of the given origin.
 * Also rejects asset files (images, CSS, JS, fonts, etc.) and non-http protocols.
 *
 * @param href     - The URL to check.
 * @param baseUrl  - The origin URL (used to resolve relative paths and compare hosts).
 * @returns The resolved absolute URL if internal, or `null` if external/asset/invalid.
 */
export const resolveInternalUrl = (href: string, baseUrl: string): string | null => {
  try {
    const base = new URL(baseUrl);
    const resolved = new URL(href, base);

    // Only follow http/https links — skip mailto:, tel:, javascript:, etc.
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;

    // Must be same hostname (subdomain-strict)
    if (resolved.hostname !== base.hostname) return null;

    // Skip common asset extensions — these aren't content pages
    const ASSET_EXTENSIONS = /\.(png|jpe?g|gif|svg|webp|ico|css|js|mjs|woff2?|ttf|eot|mp[34]|webm|pdf|zip|gz|tar)$/i;
    if (ASSET_EXTENSIONS.test(resolved.pathname)) return null;

    return resolved.toString();
  } catch {
    return null;
  }
};

/**
 * Extracts a normalized Twitter/X handle from a URL or raw handle string.
 * Returns the lowercase handle without `@`, or null if not parseable.
 *
 * @example
 * ```ts
 * extractTwitterHandle('https://x.com/ExampleToken')   // 'exampletoken'
 * extractTwitterHandle('https://twitter.com/@foo')      // 'foo'
 * extractTwitterHandle('@SomeHandle')                   // 'somehandle'
 * ```
 */
export const extractTwitterHandle = (input: string): string | null => {
  if (!input) return null;

  // Try to parse as URL first
  const urlMatch = input.match(/(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/(@?[\w]+)/i);
  if (urlMatch) {
    return urlMatch[1].replace(/^@/, '').toLowerCase();
  }

  // Might be a raw handle like "@exampletoken" or "exampletoken"
  const trimmed = input.trim().replace(/^@/, '');
  // Basic sanity check — Twitter handles are 1-15 word chars
  if (/^\w{1,15}$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }

  return null;
};
