/**
 * Social link extraction and comparison for the Sprinter.
 *
 * Scans page content for Twitter/X links, then compares the found
 * handles against the token's metadata to detect matches, mismatches,
 * or missing social links.
 */

import { SprintCheckResult } from '../../types/sprinter';
import { extractTwitterHandle } from '../utils/normalize';
import { PageData } from './ca-check';

/** Data about a single link found on a page. */
interface FoundLink {
  /** The raw href value. */
  href: string;
  /** URL of the page where this link was found. */
  pageUrl: string;
}

/**
 * Extracts all Twitter/X links from the page's HTML.
 * Uses regex to find href values pointing to x.com or twitter.com.
 *
 * @param page - Page data containing the HTML to scan.
 * @returns Array of Twitter/X links found on the page.
 */
const extractTwitterLinks = (page: PageData): FoundLink[] => {
  const links: FoundLink[] = [];

  // Match href="..." attributes pointing to Twitter/X
  const hrefRegex = /href=["']([^"']*?)["']/gi;
  let match: RegExpExecArray | null;

  while ((match = hrefRegex.exec(page.html)) !== null) {
    const href = match[1];
    if (/(?:x\.com|twitter\.com)\/[\w]/i.test(href)) {
      links.push({ href, pageUrl: page.url });
    }
  }

  return links;
};

/**
 * Checks whether Twitter/X social links on the website match the token metadata.
 *
 * @param pages          - Extracted data from all crawled pages.
 * @param expectedTwitter - The token's Twitter URL from metadata (e.g. "https://x.com/exampletoken").
 * @returns A SprintCheckResult for the Twitter check.
 */
export const runTwitterCheck = (pages: PageData[], expectedTwitter: string | undefined): SprintCheckResult => {
  // If the token has no Twitter in its metadata, we can't compare
  if (!expectedTwitter) {
    return {
      check: 'social_twitter',
      flag: 'not_found',
      summary: 'Token has no Twitter/X in its metadata — nothing to compare',
    };
  }

  const expectedHandle = extractTwitterHandle(expectedTwitter);
  if (!expectedHandle) {
    return {
      check: 'social_twitter',
      flag: 'not_found',
      summary: 'Could not parse Twitter handle from token metadata',
      expected: expectedTwitter,
    };
  }

  // Collect all Twitter links from all pages
  const allTwitterLinks: FoundLink[] = [];
  for (const page of pages) {
    allTwitterLinks.push(...extractTwitterLinks(page));
  }

  if (allTwitterLinks.length === 0) {
    return {
      check: 'social_twitter',
      flag: 'not_found',
      summary: 'No Twitter/X links found on any page',
      expected: expectedHandle,
    };
  }

  // Check each found link against the expected handle
  for (const link of allTwitterLinks) {
    const foundHandle = extractTwitterHandle(link.href);
    if (!foundHandle) continue;

    if (foundHandle === expectedHandle) {
      return {
        check: 'social_twitter',
        flag: 'match',
        summary: `Twitter/X handle @${foundHandle} matches token metadata`,
        expected: expectedHandle,
        found: foundHandle,
        foundOnUrl: link.pageUrl,
      };
    }
  }

  // Twitter links found, but none match — get the first one for reporting
  const firstFound = allTwitterLinks[0];
  const firstHandle = extractTwitterHandle(firstFound.href);

  return {
    check: 'social_twitter',
    flag: 'mismatch',
    summary: `Twitter/X link on site (@${firstHandle ?? firstFound.href}) doesn't match metadata (@${expectedHandle})`,
    expected: expectedHandle,
    found: firstHandle ?? firstFound.href,
    foundOnUrl: firstFound.pageUrl,
  };
};
