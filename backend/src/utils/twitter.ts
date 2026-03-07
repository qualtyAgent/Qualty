/**
 * X/Twitter URL paths that are NOT user profiles.
 *
 * e.g., x.com/search, x.com/settings, x.com/home — these look like handles
 * in the URL but are actually platform pages. Also includes `i` which is the
 * prefix for community URLs like `x.com/i/communities/123`.
 *
 * Shared across the codebase — used by both {@link isTwitterProfileUrl} (token
 * metadata merge) and `extractHandle()` (twitter-agent claim extraction).
 */
export const NON_HANDLE_PATHS = new Set([
  'i',
  'intent',
  'search',
  'home',
  'explore',
  'notifications',
  'messages',
  'settings',
  'hashtag',
  'compose',
]);

/**
 * Checks whether a URL points to an X/Twitter user profile (not a platform page).
 *
 * Returns `false` for community URLs (`x.com/i/communities/...`), search pages,
 * settings, etc. — anything where the first path segment is in {@link NON_HANDLE_PATHS}.
 * Also returns `false` for non-Twitter URLs.
 *
 * @example
 * isTwitterProfileUrl('https://x.com/elonmusk')                // true
 * isTwitterProfileUrl('https://x.com/i/communities/123')       // false
 * isTwitterProfileUrl('https://x.com/search')                  // false
 * isTwitterProfileUrl('https://example.com/foo')               // false
 */
export const isTwitterProfileUrl = (url: string): boolean => {
  // Extract the first path segment from an x.com or twitter.com URL
  const match = url.match(/(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/(@?[\w]+)/i);
  if (!match) return false;

  // Strip optional @ prefix and check against known platform pages
  const segment = match[1].replace(/^@/, '').toLowerCase();
  return !NON_HANDLE_PATHS.has(segment);
};

/**
 * Extracts a display-ready `@handle` from an X/Twitter URL or raw handle string.
 * If the input doesn't match, returns it unchanged.
 *
 * @example
 * extractDisplayHandle('https://x.com/elonmusk') // '@elonmusk'
 * extractDisplayHandle('elonmusk')               // 'elonmusk'
 */
export const extractDisplayHandle = (input: string): string => {
  const match = input.match(/(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/(@?[\w]+)/i);
  if (match) return '@' + match[1].replace(/^@/, '');

  return input;
};
