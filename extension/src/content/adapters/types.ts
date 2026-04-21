/**
 * DexAdapter — per-DEX strategy for locating the token's mint address on the
 * current page and picking an anchor element near which the Qualty badge
 * should appear.
 *
 * One adapter per supported DEX. `content/index.ts` picks the adapter whose
 * `hostPattern` matches the current `location.host`.
 */

export type AnchorPlacement =
  /** Put the badge immediately before the anchor. */
  | "before"
  /** Put the badge immediately after the anchor. */
  | "after"
  /** Append the badge as the last child of the anchor (slots into an icon row). */
  | "append-child";

export interface ResolvedAnchor {
  element: HTMLElement;
  placement: AnchorPlacement;
}

export interface DexAdapter {
  /** Human-readable name for logging. */
  name: string;
  /** Matches against `location.host` — return true if this adapter should run on the page. */
  matches: (host: string) => boolean;
  /** Extract the Solana mint for the currently-viewed token, or null if none is present. */
  detectAddress: (url: URL, doc: Document) => string | null;
  /**
   * Locate the DOM element near which the Qualty badge should appear.
   *
   * Returns null while the page is still loading the relevant nodes — callers
   * retry via the `MutationObserver` in `observeRoute.ts`.
   */
  resolveAnchor: (doc: Document) => ResolvedAnchor | null;
}
