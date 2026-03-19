/** Returns true if the string starts with `http://` or `https://`. */
export const hasProtocol = (url: string): boolean => url.startsWith('https://') || url.startsWith('http://');

/** Prepends `https://` if the URL has no protocol. */
export const ensureProtocol = (url: string): string => (hasProtocol(url) ? url : `https://${url}`);
