import { findMintInDom, isValidMint } from "../../shared/solana";
import type { DexAdapter, ResolvedAnchor } from "./types";

/**
 * Adapter for birdeye.so.
 *
 * URL shape: `https://birdeye.so/token/<mint>?chain=solana` — mint is the path
 * segment; the `chain=solana` query acts as a guard to avoid firing on Base /
 * BSC / Ethereum token pages.
 *
 * Anchor: the token-header action row that contains the copy-CA + external
 * links + star buttons.
 */
export const birdeyeAdapter: DexAdapter = {
  name: "birdeye.so",
  matches: (host) => host === "birdeye.so" || host.endsWith(".birdeye.so"),

  detectAddress: (url, doc) => {
    if (url.searchParams.get("chain") && url.searchParams.get("chain") !== "solana") return null;

    const match = url.pathname.match(/\/token\/([^/?#]+)/);
    if (match && isValidMint(match[1])) return match[1];

    return findMintInDom(doc);
  },

  resolveAnchor: (doc): ResolvedAnchor | null => {
    const actions = doc.querySelector<HTMLElement>(
      "[data-testid='token-actions'], [class*='token-actions'], [class*='TokenHeader__actions']",
    );
    if (actions) return { element: actions, placement: "append-child" };

    const header = doc.querySelector<HTMLElement>("[class*='token-header'], header");
    if (header) return { element: header, placement: "append-child" };
    return null;
  },
};
