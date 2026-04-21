import { findMintInDom, isValidMint } from "../../shared/solana";
import type { DexAdapter, ResolvedAnchor } from "./types";

/**
 * Adapter for gmgn.ai.
 *
 * URL shape: `https://gmgn.ai/sol/token/<mint>` — mint is the last path
 * segment under the `/sol/token/` prefix.
 *
 * Anchor: the token-header icon strip. GMGN's layout rebuilds a lot on route
 * change, so the adapter falls back to the header element when the socials
 * row isn't present yet and relies on `MutationObserver` to retry.
 */
export const gmgnAdapter: DexAdapter = {
  name: "gmgn.ai",
  matches: (host) => host === "gmgn.ai" || host.endsWith(".gmgn.ai"),

  detectAddress: (url, doc) => {
    const match = url.pathname.match(/\/sol\/token\/([^/?#]+)/);
    if (match && isValidMint(match[1])) return match[1];
    return findMintInDom(doc);
  },

  resolveAnchor: (doc): ResolvedAnchor | null => {
    const socials = doc.querySelector<HTMLElement>(
      "[data-testid='token-social-list'], [class*='token-social'], [class*='social-list']",
    );
    if (socials) return { element: socials, placement: "append-child" };

    const header = doc.querySelector<HTMLElement>("[class*='token-header'], header");
    if (header) return { element: header, placement: "append-child" };
    return null;
  },
};
