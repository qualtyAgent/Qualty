/**
 * URL normalization helpers for the Sprinter crawler.
 * Used to deduplicate URLs during multi-page crawling and to
 * filter internal vs external links.
 */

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
