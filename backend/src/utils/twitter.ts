/**
 * Returns `true` if the string looks like an X/Twitter profile URL.
 *
 * @example
 * isTwitterUrl('https://x.com/elonmusk') // true
 * isTwitterUrl('random string')          // false
 */
export const isTwitterUrl = (input: string): boolean => {
  return /^(https?:\/\/)?(www\.)?(x|twitter)\.com\/[\w]+/i.test(input);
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
