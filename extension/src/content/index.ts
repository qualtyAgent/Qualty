/**
 * Content-script entry point.
 *
 * Picks the DEX adapter for the current host, then subscribes to URL / DOM
 * changes. On every change:
 *   1. Re-detect the mint via the adapter.
 *   2. If found, resolve the anchor and (re)mount the Qualty badge.
 *   3. If not found (e.g. user navigated to a landing page), unmount the badge.
 *
 * The adapter handles host-specific quirks; this file stays host-agnostic.
 */

import { pickAdapter } from "./adapters";
import { onRouteOrDomChange } from "./observeRoute";
import { mountBadge, unmountBadge } from "./overlay/mount";

const adapter = pickAdapter(location.host);
if (!adapter) {
  // The manifest's `matches` pattern is a coarse filter; a subdomain we don't
  // specifically support (e.g. dev.dexscreener.com) may slip through. Bail quietly.
  console.debug("[Qualty] No adapter for host", location.host);
} else {
  onRouteOrDomChange(() => {
    const address = adapter.detectAddress(new URL(location.href), document);
    if (!address) {
      unmountBadge();
      return;
    }
    const anchor = adapter.resolveAnchor(document);
    if (!anchor) return; // Anchor not in DOM yet — the observer will fire again.
    mountBadge(address, anchor).catch((err: unknown) => {
      console.warn("[Qualty] Failed to mount badge", err);
    });
  });
}
