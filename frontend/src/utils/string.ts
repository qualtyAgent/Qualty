// ============================================
// utils/string.ts — Shared helper/utility functions
// ============================================
// These are small, reusable functions used across multiple components.
// They handle formatting data for display — converting raw values
// (URLs, addresses, numbers) into human-friendly strings.
//
// Ported from the old check.js, now as typed TypeScript functions.

// ============================================
// cleanUrl — Extract hostname from a URL
// ============================================
// Takes a full URL and returns just the hostname for display.
// Example: "https://www.mytoken.com/about" → "mytoken.com"
//
// Why: Full URLs are too long and ugly to show in the UI.
// Users just need to see the domain name at a glance.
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

// ============================================
// shortenAddress — Truncate long crypto addresses
// ============================================
// Takes a full contract address and shows only the first 6 and last 4 characters.
// Example: "2EYvskXTncMS11vejJcWHh8fPaCFy6bzDcVnmofEpump" → "2EYvsk...pump"
//
// Why: Crypto addresses are 32-44+ characters long — way too long to display
// in full. This "first...last" pattern is standard across all crypto UIs
// (MetaMask, Etherscan, Solscan, etc.) because it lets users verify the
// address at a glance without taking up excessive space.
export const shortenAddress = (addr: string): string => {
  if (!addr) return "";
  // .slice(0, 6) = first 6 characters
  // .slice(-4) = last 4 characters (negative index counts from the end)
  return addr.slice(0, 6) + "..." + addr.slice(-4);
};

// ============================================
// formatUsd — Format a number as USD currency
// ============================================
// Converts raw numbers into human-readable USD strings with
// appropriate suffixes for large values.
// Examples:
//   1500000  → "$1.50M"  (millions)
//   45000    → "$45.0K"  (thousands)
//   0.50     → "$0.50"   (small values)
//   0 / null → "—"       (missing data)
//
// Why: Raw numbers like "1500000" are hard to read. Financial UIs
// always abbreviate large numbers with M/K suffixes.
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
