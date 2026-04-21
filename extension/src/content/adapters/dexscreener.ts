import { findMintInDom } from "../../shared/solana";
import type { DexAdapter, ResolvedAnchor } from "./types";

/**
 * Adapter for dexscreener.com.
 *
 * URL shape: `https://dexscreener.com/solana/<pair>` — the path contains the
 * pair address, NOT the token mint, so we always have to scan the DOM for the
 * copy-CA button. DexScreener renders the mint into elements with data
 * attributes like `data-clipboard-text` on the copy-address button.
 *
 * Anchor: the pair-info icon row next to the copy/share/star buttons.
 */
export const dexscreenerAdapter: DexAdapter = {
  name: "dexscreener",
  matches: (host) => host === "dexscreener.com" || host.endsWith(".dexscreener.com"),

  detectAddress: (url, doc) => {
    if (!url.pathname.startsWith("/solana/")) return null;
    return findMintInDom(doc);
  },

  resolveAnchor: (doc): ResolvedAnchor | null => {
    // Actions row near the chart header — copy-CA / share / star, etc. This anchor
    // is the closest stable "icon strip" on the page; if it can't be found we
    // fall back to the pair-info header so the badge still renders.
    const actions = doc.querySelector<HTMLElement>(".ds-dex-pair-header [class*='action'], [class*='pair-header-top']");
    if (actions) return { element: actions, placement: "append-child" };

    const header = doc.querySelector<HTMLElement>(".ds-dex-pair-header, [class*='pair-header']");
    if (header) return { element: header, placement: "append-child" };
    return null;
  },
};
