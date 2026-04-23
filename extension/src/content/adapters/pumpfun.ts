import { isValidMint } from "../../shared/solana";
import type { DexAdapter, ResolvedAnchor } from "./types";

/**
 * Adapter for pump.fun.
 *
 * URL shape: `https://pump.fun/coin/<mint>` — mint is the last path segment.
 * The URL acts as the whitelist: only `/coin/<mint>` pages show the pill; the
 * pump.fun homepage, board feed, and profile pages are intentionally excluded.
 *
 * Anchor: the horizontal row containing the Share + "Copy mint address" buttons
 * at the top of the coin page. Parent of that copy button is a
 * `<div class="flex items-center flex-wrap gap-2">` — we rely on the button's
 * stable `aria-label` and grab its parent.
 */
const TOKEN_PATH_RE = /^\/coin\/([^/?#]+)\/?$/;

export const pumpfunAdapter: DexAdapter = {
  name: "pump.fun",
  matches: (host) => host === "pump.fun" || host.endsWith(".pump.fun"),

  detectAddress: (url) => {
    const match = url.pathname.match(TOKEN_PATH_RE);
    if (match && isValidMint(match[1])) return match[1];
    return null;
  },

  resolveAnchor: (doc): ResolvedAnchor | null => {
    const copyBtn = doc.querySelector<HTMLElement>("button[aria-label='Copy mint address']");
    const actionRow = copyBtn?.parentElement;
    if (actionRow instanceof HTMLElement) return { element: actionRow, placement: "append-child" };

    const shareBtn = doc.querySelector<HTMLElement>("button[aria-label='Share coin']");
    const shareRow = shareBtn?.parentElement;
    if (shareRow instanceof HTMLElement) return { element: shareRow, placement: "append-child" };

    return null;
  },
};
