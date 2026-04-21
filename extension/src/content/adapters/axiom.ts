import { findMintInDom, isValidMint } from "../../shared/solana";
import type { DexAdapter, ResolvedAnchor } from "./types";

/**
 * Adapter for axiom.trade.
 *
 * URL shape: `/meme/<mint>` or `/t/<mint>` — the mint is the last path
 * segment. Anchor: the token-header icon row that sits to the right of the
 * token image and next to the copy-CA / share / star icons, matching the
 * mockup where the Qualty pill slots in beside the existing social icons.
 */
export const axiomAdapter: DexAdapter = {
  name: "axiom.trade",
  matches: (host) => host === "axiom.trade" || host.endsWith(".axiom.trade"),

  detectAddress: (url, doc) => {
    const match = url.pathname.match(/^\/(?:meme|t|token)\/([^/?#]+)/);
    if (match && isValidMint(match[1])) return match[1];
    return findMintInDom(doc);
  },

  resolveAnchor: (doc): ResolvedAnchor | null => {
    // Axiom's token page has a horizontal row of small icon buttons (copy, share,
    // external links, socials). Selecting by `aria-label` on copy/share keeps
    // us resilient to Tailwind-style class churn.
    const copyBtn = doc.querySelector<HTMLElement>(
      "button[aria-label*='copy' i], button[data-testid*='copy' i], button[title*='copy' i]",
    );
    const iconRow = copyBtn?.closest<HTMLElement>("div, nav, header");
    if (iconRow) return { element: iconRow, placement: "append-child" };

    const header = doc.querySelector<HTMLElement>("header, [class*='token-header']");
    if (header) return { element: header, placement: "append-child" };
    return null;
  },
};
