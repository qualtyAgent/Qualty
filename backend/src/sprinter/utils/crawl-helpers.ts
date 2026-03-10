/**
 * Pure helper functions for the Sprinter crawler.
 *
 * These have no dependency on Playwright, class state, or loggers —
 * they operate purely on strings and URLs.
 */

import { resolveInternalUrl } from './normalize';

// ====================================================================
// Constants
// ====================================================================

/**
 * High-value paths probed even if not discovered via links.
 * Ordered by priority — docs/about pages first since they're
 * most likely to contain CAs and social links.
 */
export const PROBE_PATHS = ['/docs', '/documentation', '/about', '/tokenomics', '/token', '/contract', '/faq', '/wiki'];

/**
 * Path segments that indicate a "docs-like" high-priority page.
 * Used to sort the crawl queue so these pages are visited first.
 */
export const HIGH_PRIORITY_SEGMENTS = ['doc', 'about', 'token', 'contract', 'faq', 'wiki'];

// ====================================================================
// Functions
// ====================================================================

/**
 * Extracts internal links from a page's HTML via `href` attributes.
 * Returns deduplicated absolute URLs (including those with hash fragments).
 */
export const discoverLinks = (html: string, baseUrl: string): string[] => {
  const seen = new Set<string>();
  const links: string[] = [];

  const hrefRegex = /href=["']([^"']*?)["']/gi;
  let match: RegExpExecArray | null;

  while ((match = hrefRegex.exec(html)) !== null) {
    const href = match[1];
    if (!href || href === '#') continue;

    // Resolve pure hash links against the current page
    if (href.startsWith('#')) {
      try {
        const base = new URL(baseUrl);
        const withHash = `${base.origin}${base.pathname}${href}`;
        if (!seen.has(withHash)) {
          seen.add(withHash);
          links.push(withHash);
        }
      } catch {
        /* invalid base */
      }

      continue;
    }

    const resolved = resolveInternalUrl(href, baseUrl);
    if (!resolved) continue;

    if (!seen.has(resolved)) {
      seen.add(resolved);
      links.push(resolved);
    }
  }

  return links;
};

/**
 * Sorts URLs so high-value pages (docs, about, tokenomics) come first.
 * The homepage is always first (handled separately), so this only applies
 * to the crawl queue of subpages.
 */
export const prioritizeUrls = (urls: string[]): string[] => {
  return [...urls].sort((a, b) => getUrlPriority(b) - getUrlPriority(a));
};

/** Returns a priority score for a URL. Higher = more important. */
export const getUrlPriority = (url: string): number => {
  try {
    const pathname = new URL(url).pathname.toLowerCase();

    if (HIGH_PRIORITY_SEGMENTS.some((seg) => pathname.includes(seg))) return 10;

    const depth = pathname.split('/').filter(Boolean).length;
    if (depth <= 1) return 5;

    return 1;
  } catch {
    return 0;
  }
};

/** Generates probe URLs for common subpaths that might contain CAs or social links. */
export const buildProbeUrls = (baseUrl: string): string[] => {
  try {
    const base = new URL(baseUrl);
    return PROBE_PATHS.map((path) => `${base.origin}${path}`);
  } catch {
    return [];
  }
};
