import { findMintInDom, isValidMint } from "../../shared/solana";
import type { DexAdapter, ResolvedAnchor } from "./types";

/**
 * Adapter for padre.gg (trading terminal at `trade.padre.gg`).
 *
 * URL shape: `/trade/<chain>/<pool>` — the path segment is a pool address, not
 * the token mint, so URL-based mint detection is unreliable. Padre's token
 * header lives inside `[data-testid="token-info"]` and links out to Solscan, X,
 * pump.fun, and DexScreener — we pull the mint from the Solscan link.
 *
 * The URL path IS used as a gate: we only activate on `/trade/<chain>/<id>`
 * so the pill can't leak onto explore / pulse / home / trending list pages
 * whose DOMs might happen to contain Solscan or X-search links too.
 *
 * Anchor: padre wraps the age indicator ("1mo" / "2d" etc.) in the Solscan
 * anchor, which sits directly inside the flex socials row under the token
 * name. The link's direct parent is the row we want.
 */
const SOLSCAN_TOKEN_RE = /solscan\.io\/token\/([1-9A-HJ-NP-Za-km-z]{32,44})/;

/** Exactly matches `/trade/<chain>/<poolOrMint>` — nothing else qualifies. */
const TOKEN_PATH_RE = /^\/trade\/[^/]+\/[^/?#]+\/?$/;

const findSolscanLink = (doc: Document): HTMLAnchorElement | null =>
  doc.querySelector<HTMLAnchorElement>("a[href*='solscan.io/token/']");

const mintFromSolscan = (doc: Document): string | null => {
  const match = findSolscanLink(doc)?.href.match(SOLSCAN_TOKEN_RE);
  return match && isValidMint(match[1]) ? match[1] : null;
};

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

export const padreAdapter: DexAdapter = {
  name: "padre.gg",
  matches: (host) => host === "padre.gg" || host.endsWith(".padre.gg"),

  detectAddress: (url, doc) => {
    // Whitelist: only run on token trade pages. Padre's explore / pulse / home
    // routes happen to embed Solscan/X links too, so without this gate the
    // pill would mount on list views.
    if (!TOKEN_PATH_RE.test(url.pathname)) return null;
    return mintFromSolscan(doc) ?? mintFromXSearch(doc) ?? findMintInDom(doc);
  },

  resolveAnchor: (doc): ResolvedAnchor | null => {
    // Padre splits the token header into two rows:
    //   Row 1 — pair name + social icons (pump.fun, X, globe, dexscreener)
    //   Row 2 — age indicator ("1mo") + a short info cluster; the Solscan link
    //           wraps the age label here
    // We want the pill inline with row 1, so we target the first anchor that
    // lives among the social icons (pump.fun is present for pump-origin tokens,
    // x.com/search is near-universal). Walk up until we hit a flex row of
    // reasonable height (~20–60 px) with multiple children — that's the
    // icons row, not the anchor's own wrapper.
    const rowOneSignal =
      doc.querySelector<HTMLAnchorElement>("a[href*='pump.fun/coin/']") ??
      doc.querySelector<HTMLAnchorElement>("a[href*='x.com/search?q=']") ??
      doc.querySelector<HTMLAnchorElement>("a[href*='twitter.com/search?q=']");

    // Walk up until we hit a container with several children — that's the
    // icons row (pump.fun, X, globe, dex, etc. ≈ 7 anchors). Dimensions are
    // a bad signal here: appending the pill changes the parent's height,
    // which would push the next observer tick past any height threshold and
    // kick the pill to a different parent, causing the "jumping" flicker.
    // Children count is stable across ticks.
    let cursor: HTMLElement | null = rowOneSignal?.parentElement ?? null;
    while (cursor) {
      if (cursor.children.length >= 3) {
        return { element: cursor, placement: "append-child" };
      }
      cursor = cursor.parentElement;
    }

    // Fallbacks if the icons row isn't present (non-pump, non-X tokens):
    // solscan row (row 2) first, then the whole token-info header.
    const solscanRow = findSolscanLink(doc)?.parentElement;
    if (solscanRow instanceof HTMLElement) return { element: solscanRow, placement: "append-child" };

    const header = doc.querySelector<HTMLElement>("[data-testid='token-info']");
    if (header) return { element: header, placement: "append-child" };

    return null;
  },
};
