/**
 * Extract the hostname from a URL for display.
 *
 * Strips the protocol and `www.` prefix so only the domain remains.
 *
 * @example cleanUrl("https://www.mytoken.com/about") // → "mytoken.com"
 */
export const cleanUrl = (url: string): string => {
  try {
    // The URL constructor needs a protocol (https://) to parse correctly.
    // If the URL doesn't start with "http", we prepend "https://" so
    // the parser can extract the hostname.
    const u = new URL(url.startsWith("http") ? url : "https://" + url);
    // Strip the "www." prefix — it's redundant for display purposes.
    // The regex /^www\./ matches "www." only at the START of the string.
    return u.hostname.replace(/^www\./, "");
  } catch {
    // If the URL is malformed and can't be parsed, just return it as-is.
    // Better to show something than crash.
    return url;
  }
};

/**
 * Truncate a crypto address to `first6...last4` for display.
 *
 * @example shortenAddress("7nX2bKLRzE9pBHqdFjna1C3pvSoifrRACLRxtiRYpump") // → "7nX2bK...pump"
 */
export const shortenAddress = (addr: string): string => {
  if (!addr) return "";
  // .slice(0, 6) = first 6 characters
  // .slice(-4) = last 4 characters (negative index counts from the end)
  return addr.slice(0, 6) + "..." + addr.slice(-4);
};

/**
 * Convert a lamport integer to a human-readable SOL string (6 decimals).
 *
 * Solana balances are stored in lamports (1 SOL = 1,000,000,000 lamports).
 *
 * @example lamportsToSol(1_500_000_000) // → "1.500000"
 */
export const lamportsToSol = (lamports: number): string => {
  return (lamports / 1_000_000_000).toFixed(6);
};

/**
 * Format a dollar amount for display — 2 decimals for >= $1, 4 for smaller.
 *
 * @example formatCost(12.5)    // → "$12.50"
 * @example formatCost(0.0042)  // → "$0.0042"
 */
export const formatCost = (amount: number): string => {
  if (amount >= 1) return `$${amount.toFixed(2)}`;
  return `$${amount.toFixed(4)}`;
};

/**
 * Format milliseconds into a compact human-readable duration.
 *
 * @example formatDuration(150_000) // → "2m 30s"
 * @example formatDuration(45_000)  // → "45s"
 * @example formatDuration(120_000) // → "2m"
 */
export const formatDuration = (ms: number): string => {
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
};

/**
 * Format a number as a human-readable USD string with M/K suffixes.
 *
 * Returns an em-dash for null/undefined values.
 *
 * @example
 * formatUsd(1500000) // → "$1.50M"
 * formatUsd(45000)   // → "$45.0K"
 * formatUsd(0.50)    // → "$0.50"
 * formatUsd(null)    // → "—"
 */
export const formatUsd = (value: number | undefined | null): string => {
  // If the value is null or undefined, show an em-dash (—).
  // This is a common UI pattern for "no data available".
  // We use == null (loose equality) to catch both null and undefined,
  // but NOT zero — a token can legitimately have $0 market cap.
  if (value == null) return "\u2014";

  // The underscore in 1_000_000 is a numeric separator — it's identical
  // to 1000000 but MUCH easier to read for humans. JavaScript ignores it.
  if (value >= 1_000_000) return "$" + (value / 1_000_000).toFixed(2) + "M";
  if (value >= 1_000) return "$" + (value / 1_000).toFixed(1) + "K";

  // .toFixed(2) rounds to exactly 2 decimal places and returns a string.
  return "$" + value.toFixed(2);
};
