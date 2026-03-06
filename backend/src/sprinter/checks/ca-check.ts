/**
 * Contract Address (CA) detection logic for the Sprinter.
 *
 * Scans a page's visible text and raw HTML for the token's Solana address.
 * Detects exact matches, truncated displays (e.g. "7akW...pump"), and
 * the presence of a DIFFERENT Solana address (potential impersonation).
 */

import { SprintCheckResult } from '../../types/sprinter';

/** Data extracted from a single page, passed to each check function. */
export interface PageData {
  /** All visible text on the page (innerText). */
  innerText: string;
  /** Full HTML source (includes hidden elements, data attributes, etc.). */
  html: string;
  /** The URL of the page this data was extracted from. */
  url: string;
}

/**
 * Regex matching Solana base58 addresses (32-44 alphanumeric chars, no 0/O/I/l).
 * Used to detect ANY Solana address on a page so we can flag when a DIFFERENT
 * address appears instead of (or alongside) the expected one.
 */
const SOLANA_ADDRESS_REGEX = /[1-9A-HJ-NP-Za-km-z]{32,44}/g;

/**
 * Checks whether the token's contract address appears on a page.
 *
 * Detection layers (in order of confidence):
 * 1. **Exact match** in visible text or HTML (highest confidence)
 * 2. **Truncated match** — patterns like "7akW...pump" (first 4 + last 4 chars)
 * 3. **Different CA** — a Solana-like address is present but doesn't match
 *
 * @param pages   - Extracted data from all crawled pages.
 * @param address - The expected Solana contract address.
 * @returns A SprintCheckResult for the CA check.
 */
export const runCaCheck = (pages: PageData[], address: string): SprintCheckResult => {
  // Track the best result across all pages — exact match wins over truncated
  let bestResult: SprintCheckResult | null = null;
  let differentCaFound: { ca: string; url: string } | null = null;

  for (const page of pages) {
    // --- Layer 1: Exact match in text or HTML ---
    if (page.innerText.includes(address) || page.html.includes(address)) {
      return {
        check: 'ca',
        flag: 'match',
        summary: `Contract address found on ${page.url}`,
        expected: address,
        found: address,
        foundOnUrl: page.url,
      };
    }

    // --- Layer 2: Truncated match (e.g. "7akW...pump" or "7akW…pump") ---
    // Many sites display shortened addresses with first/last 4-6 chars
    const prefix = address.slice(0, 4);
    const suffix = address.slice(-4);
    // Match patterns with ... or … or any number of dots between prefix and suffix
    const truncatedPattern = new RegExp(`${escapeRegex(prefix)}[.\\u2026]{2,6}${escapeRegex(suffix)}`, 'i');
    if (truncatedPattern.test(page.innerText) || truncatedPattern.test(page.html)) {
      // Truncated match is good but we keep searching for an exact match
      if (!bestResult || bestResult.flag !== 'match') {
        bestResult = {
          check: 'ca',
          flag: 'match',
          summary: `Truncated contract address found on ${page.url}`,
          expected: address,
          found: `${prefix}...${suffix}`,
          foundOnUrl: page.url,
        };
      }
    }

    // --- Layer 3: Look for a DIFFERENT Solana address ---
    // Reset the regex lastIndex for each page (global flag means it's stateful)
    SOLANA_ADDRESS_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = SOLANA_ADDRESS_REGEX.exec(page.innerText)) !== null) {
      const foundAddress = match[0];
      // Skip if it's the expected address (already handled above as non-match)
      if (foundAddress === address) continue;
      // Skip very short matches that are probably not real addresses (min 32 chars)
      if (foundAddress.length < 32) continue;
      // Record the first different CA found
      if (!differentCaFound) {
        differentCaFound = { ca: foundAddress, url: page.url };
      }
    }
  }

  // If we found a truncated match, return it
  if (bestResult) return bestResult;

  // If a different CA was found (and our CA was NOT found), that's a mismatch
  if (differentCaFound) {
    return {
      check: 'ca',
      flag: 'mismatch',
      summary: `Different contract address found on ${differentCaFound.url}`,
      expected: address,
      found: differentCaFound.ca,
      foundOnUrl: differentCaFound.url,
    };
  }

  // Nothing found on any page
  return {
    check: 'ca',
    flag: 'not_found',
    summary: 'Contract address not found on any page',
    expected: address,
  };
};

/** Escapes special regex characters in a string so it can be used in `new RegExp()`. */
const escapeRegex = (str: string): string => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
