import { findMintInDom, isValidMint } from "../../shared/solana";
import type { DexAdapter, ResolvedAnchor } from "./types";

/**
 * Adapter for pump.fun.
 *
 * URL shape: `https://pump.fun/coin/<mint>` — mint is the last path segment.
 * Anchor: the token-header icon/social row rendered above the trade panel.
 * When the row hasn't rendered yet, fall back to the page `<header>` so the
 * badge still appears; `MutationObserver` reruns this whenever the DOM changes.
 */
export const pumpfunAdapter: DexAdapter = {
  name: "pump.fun",
  matches: (host) => host === "pump.fun" || host.endsWith(".pump.fun"),

  detectAddress: (url, doc) => {
    const match = url.pathname.match(/^\/coin\/([^/?#]+)/);
    if (match && isValidMint(match[1])) return match[1];
    return findMintInDom(doc);
  },

  resolveAnchor: (doc): ResolvedAnchor | null => {
    // The socials row sits inside the token header. Various recent pump.fun builds
    // differ on class names, so key off attributes that are stable across revisions.
    const iconRow = doc.querySelector<HTMLElement>(
      "[data-testid='token-socials'], [data-testid='coin-header-socials']",
    );
    if (iconRow) return { element: iconRow, placement: "append-child" };

    const header = doc.querySelector<HTMLElement>("main header, header");
    if (header) return { element: header, placement: "append-child" };
    return null;
  },
};
