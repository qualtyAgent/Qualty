import { findMintInDom, isValidMint } from "../../shared/solana";
import type { DexAdapter, ResolvedAnchor } from "./types";

/**
 * Adapter for dexscreener.com.
 *
 * URL shape: `https://dexscreener.com/solana/<pair>` — the path contains the
 * pair address, not the token mint, so the adapter scans the DOM for the
 * mint. DexScreener renders two stable mint carriers: a Solscan token link
 * in the right-hand info pane and a Dexscreener marketplace link with a
 * `tokenAddress=` query parameter.
 *
 * Anchor: the `<header class="chakra-stack …">` at the top of the right-hand
 * token info pane. It renders the token name + three-dot overflow menu, and
 * has enough horizontal slack to fit the Qualty pill without squeezing the
 * socials row underneath.
 */
const SOLSCAN_TOKEN_RE = /solscan\.io\/token\/([1-9A-HJ-NP-Za-km-z]{32,44})/;
const TOKEN_PATH_RE = /^\/solana\/[^/?#]+\/?$/;

const findMintFromLinks = (doc: Document): string | null => {
  const solscan = doc.querySelector<HTMLAnchorElement>("a[href*='solscan.io/token/']");
  const solscanMatch = solscan?.href.match(SOLSCAN_TOKEN_RE);
  if (solscanMatch && isValidMint(solscanMatch[1])) return solscanMatch[1];

  const marketplace = doc.querySelector<HTMLAnchorElement>("a[href*='tokenAddress=']");
  if (marketplace) {
    const tokenAddress = new URL(marketplace.href).searchParams.get("tokenAddress");
    if (isValidMint(tokenAddress)) return tokenAddress;
  }

  return null;
};

export const dexscreenerAdapter: DexAdapter = {
  name: "dexscreener",
  matches: (host) => host === "dexscreener.com" || host.endsWith(".dexscreener.com"),

  detectAddress: (url, doc) => {
    // Only run on `/solana/<pair>` — exactly one path segment after the
    // chain. Keeps the pill off the homepage, watchlist, new-pairs feed,
    // gainers, losers, etc., even if they're served under the same host.
    if (!TOKEN_PATH_RE.test(url.pathname)) return null;
    return findMintFromLinks(doc) ?? findMintInDom(doc);
  },

  resolveAnchor: (doc): ResolvedAnchor | null => {
    const header = doc.querySelector<HTMLElement>("header.chakra-stack");
    if (header) return { element: header, placement: "append-child" };

    const socialLabels = ["Website", "Twitter", "Telegram"];
    const socialBtn = Array.from(doc.querySelectorAll<HTMLAnchorElement>("a.chakra-link.chakra-button")).find((a) =>
      socialLabels.includes(a.textContent?.trim() ?? ""),
    );
    const socialsRow = socialBtn?.parentElement;
    if (socialsRow instanceof HTMLElement) return { element: socialsRow, placement: "append-child" };

    return null;
  },
};
