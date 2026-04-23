import { findMintInDom, isValidMint } from "../../shared/solana";
import type { DexAdapter, ResolvedAnchor } from "./types";

/**
 * Adapter for axiom.trade.
 *
 * URL shape: `/meme/<pool>` or `/t/<pool>`, sometimes with a `?chain=sol`
 * query string. Note that the path segment is the *pool* address (Meteora /
 * Raydium), NOT the token mint — so URL-based detection is unreliable and we
 * pull the mint from a DOM signal instead.
 *
 * Mint source: Axiom renders an external link pointing to
 * `https://x.com/search?q=<mint>` in the socials row, where `<mint>` is the
 * actual token mint. We parse the query string to get it.
 *
 * Anchor: the socials row sits directly under the ticker name, beside the
 * website / search / X icons. That row holds the external-link `<a>` tags
 * with `target="_blank"` — two parent levels up from any such anchor is
 * the flex row we want to append the pill into (visually placing it just to
 * the left of the market-cap text).
 */
const mintFromXSearch = (doc: Document): string | null => {
  const xSearch = doc.querySelector<HTMLAnchorElement>("a[href*='x.com/search?q='], a[href*='twitter.com/search?q=']");
  if (!xSearch) return null;
  try {
    const query = new URL(xSearch.href).searchParams.get("q")?.trim();
    return isValidMint(query) ? query : null;
  } catch {
    return null;
  }
};

/** Exactly matches `/meme/<id>`, `/t/<id>`, or `/token/<id>` — nothing else.
 *  Keeps the pill off `/pulse`, `/discover`, `/portfolio`, etc., regardless of
 *  whether those pages happen to embed x.com/search links in the DOM. */
const TOKEN_PATH_RE = /^\/(?:meme|t|token)\/[^/?#]+\/?$/;

export const axiomAdapter: DexAdapter = {
  name: "axiom.trade",
  matches: (host) => host === "axiom.trade" || host.endsWith(".axiom.trade"),

  detectAddress: (url, doc) => {
    if (!TOKEN_PATH_RE.test(url.pathname)) return null;
    return mintFromXSearch(doc) ?? findMintInDom(doc);
  },

  resolveAnchor: (doc): ResolvedAnchor | null => {
    const socialAnchors = Array.from(
      doc.querySelectorAll<HTMLAnchorElement>("a[target='_blank'][rel*='noopener'][href^='http']"),
    ).filter((a) => {
      const rect = a.getBoundingClientRect();
      return rect.height > 0 && rect.y > 0 && rect.y < 300;
    });

    const firstSocial = socialAnchors[0];
    // Chain: <a> → wrapper <div> → socials row (flex-row with multiple siblings).
    const socialsRow = firstSocial?.parentElement?.parentElement;
    if (socialsRow instanceof HTMLElement && socialsRow.children.length >= 2) {
      return { element: socialsRow, placement: "append-child" };
    }

    return null;
  },
};
