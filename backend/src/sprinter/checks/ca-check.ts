/**
 * Contract Address (CA) detection logic for the Sprinter.
 *
 * Scans a page's visible text and raw HTML for the token's Solana address.
 * Detects exact matches, truncated displays (e.g. "7akW...pump"), and
 * the presence of a DIFFERENT Solana address (potential impersonation).
 */

import { SprintCheckResult } from '../../types/sprinter';
import { PageData } from '../sprinter.types';

/**
 * Regex matching Solana base58 addresses (32-44 alphanumeric chars, no 0/O/I/l).
 * Used to detect ANY Solana address on a page so we can flag when a DIFFERENT
 * address appears instead of (or alongside) the expected one.
 *
 * Word boundaries (\b) prevent matching substrings inside longer tokens like
 * CSS class hashes, base64 strings, or JavaScript bundle content.
 */
const SOLANA_ADDRESS_REGEX = /\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g;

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
export const runCaCheck = (pages: ReadonlyArray<PageData>, address: string): SprintCheckResult => {
  // Track the best result across all pages — exact match wins over truncated
  let bestResult: SprintCheckResult | null = null;
  let differentCaFound: { ca: string; url: string } | null = null;

  // Build the truncated-address pattern once (prefix/suffix don't change per page)
  const prefix = address.slice(0, 4);
  const suffix = address.slice(-4);
  // Matches patterns like "7akW...pump" or "7akW…pump" (ellipsis or 2-6 dots)
  const truncatedPattern = new RegExp(`${escapeRegex(prefix)}[.\\u2026]{2,6}${escapeRegex(suffix)}`, 'i');

  for (const page of pages) {
    // --- Layer 1: Exact match in text or HTML ---
    if (page.innerText.includes(address) || page.html.includes(address)) {
      return {
        type: 'ca',
        status: 'match',
        summary: `Contract address found on ${page.url}`,
        expected: address,
        found: address,
        foundOnUrl: page.url,
      };
    }

    // --- Layer 2: Truncated match (e.g. "7akW...pump" or "7akW…pump") ---
    if (!bestResult && (truncatedPattern.test(page.innerText) || truncatedPattern.test(page.html))) {
      bestResult = {
        type: 'ca',
        status: 'match',
        summary: `Truncated contract address found on ${page.url}`,
        expected: address,
        found: `${prefix}...${suffix}`,
        foundOnUrl: page.url,
      };
    }

    // --- Layer 3: Look for a DIFFERENT Solana address ---
    // Reset the regex lastIndex for each page (global flag means it's stateful)
    SOLANA_ADDRESS_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = SOLANA_ADDRESS_REGEX.exec(page.innerText)) !== null) {
      // Record the first different CA found (our exact address can't appear
      // here — if it were in innerText, the includes() check above would
      // have returned an exact match already)
      if (!differentCaFound) differentCaFound = { ca: match[0], url: page.url };
    }
  }

  // If we found a truncated match, return it
  if (bestResult) return bestResult;

  // If a different CA was found (and our CA was NOT found), that's a mismatch
  if (differentCaFound) {
    return {
      type: 'ca',
      status: 'mismatch',
      summary: `Different contract address found on ${differentCaFound.url}`,
      expected: address,
      found: differentCaFound.ca,
      foundOnUrl: differentCaFound.url,
    };
  }

  // Nothing found on any page
  return {
    type: 'ca',
    status: 'not_found',
    summary: 'Contract address not found on any page',
    expected: address,
  };
};

/** Escapes special regex characters in a string so it can be used in `new RegExp()`. */
const escapeRegex = (str: string): string => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
