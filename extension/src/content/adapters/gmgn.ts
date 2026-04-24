import { isValidMint } from "../../shared/solana";
import type { DexAdapter, ResolvedAnchor } from "./types";

/**
 * Adapter for gmgn.ai.
 *
 * URL shape: `https://gmgn.ai/sol/token/<mint>`. Mint is the single path
 * segment under `/sol/token/`. Gated strictly to that route so the pill
 * can't leak onto trending / wallet / search / home pages whose DOM might
 * happen to contain a Solana-base58-looking string.
 *
 * Anchor: the token header's socials row. GMGN wraps the X/Twitter link
 * in a `<div class="g-x-account ...">` container, which is a stable GMGN-specific
 * class. The parent of that container is the horizontal row holding Twitter +
 * Website + Telegram icons next to the token name.
 */
export const gmgnAdapter: DexAdapter = {
  name: "gmgn.ai",
  matches: (host) => host === "gmgn.ai",

  detectAddress: (url) => {
    const match = url.pathname.match(/^\/sol\/token\/([^/?#]+)\/?$/);
    if (match && isValidMint(match[1])) return match[1];
    return null;
  },

  resolveAnchor: (doc): ResolvedAnchor | null => {
    const xAccount = doc.querySelector<HTMLElement>(".g-x-account");
    const socialsRow = xAccount?.parentElement;
    if (socialsRow instanceof HTMLElement) return { element: socialsRow, placement: "append-child" };

    return null;
  },
};
