/**
 * X/Twitter URL paths that are NOT user profiles.
 *
 * e.g., x.com/search, x.com/settings, x.com/home — these look like handles
 * in the URL but are actually platform pages. Also includes `i` which is the
 * prefix for community URLs like `x.com/i/communities/123`.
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
  'tos',
  'privacy',
  'login',
  'account',
  'download',
]);

/** Regex that captures the first path segment from an x.com or twitter.com URL. */
const TWITTER_URL_REGEX = /(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/(@?[\w]+)/i;

/**
 * Validates a candidate handle against X/Twitter's rules.
 *
 * Rules (from https://help.x.com/en/managing-your-account/x-username-rules):
 * - 1–15 characters (official minimum is 4, but legacy accounts like @AP exist)
 * - Only letters (A-Z), digits (0-9), and underscores
 * - Cannot be purely numeric (e.g. "12345" is not a valid handle)
 */
const isValidHandle = (handle: string): boolean => /^[A-Za-z0-9_]{1,15}$/.test(handle) && !/^\d+$/.test(handle);

/**
 * Extracts a normalized Twitter/X handle from a URL or raw handle string.
 * Returns the lowercase handle without `@`, or `null` if:
 * - the input is empty or not parseable
 * - the URL points to a platform page (search, settings, communities, etc.)
 * - the URL is not an x.com / twitter.com URL
 * - the extracted handle fails X's validation rules (>15 chars, purely numeric, etc.)
 *
 * Doubles as a profile URL validator — `extractTwitterHandle(url) !== null`
 * means the URL points to a real user profile.
 *
 * @example
 * extractTwitterHandle('https://x.com/ExampleToken')        // 'exampletoken'
 * extractTwitterHandle('https://x.com/i/communities/123')   // null
 * extractTwitterHandle('https://x.com/search')              // null
 * extractTwitterHandle('@SomeHandle')                       // 'somehandle'
 * extractTwitterHandle('elonmusk')                          // 'elonmusk'
 * extractTwitterHandle('12345')                             // null (purely numeric)
 */
export const extractTwitterHandle = (input: string): string | null => {
  if (!input) return null;

  // Try to parse as a Twitter/X URL first
  const urlMatch = input.match(TWITTER_URL_REGEX);
  if (urlMatch) {
    const handle = urlMatch[1].replace(/^@/, '').toLowerCase();

    // Filter out platform pages (x.com/search, x.com/i/communities/...)
    if (NON_HANDLE_PATHS.has(handle)) return null;

    // Validate against X's handle rules (length, allowed chars, not purely numeric)
    if (!isValidHandle(handle)) return null;

    return handle;
  }

  // Might be a raw handle like "@exampletoken" or "exampletoken"
  const trimmed = input.trim().replace(/^@/, '');
  if (isValidHandle(trimmed)) return trimmed.toLowerCase();

  return null;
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
  // Reuse the shared URL regex to extract the path segment
  const match = input.match(TWITTER_URL_REGEX);
  if (match) return '@' + match[1].replace(/^@/, '');

  return input;
};
