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
 *
 * Extension reload handling: when the user reloads the extension from
 * `chrome://extensions`, any content script already injected into a page
 * becomes "orphaned" — `chrome.runtime.*` calls throw "Extension context
 * invalidated." We detect that via `chrome.runtime?.id` (undefined on an
 * orphaned script), unsubscribe from the observer, and leave the old DOM
 * hosts in place until the user reloads the tab (at which point a fresh
 * content script injects and takes over).
 */

import { pickAdapter } from "./adapters";
import { onRouteOrDomChange } from "./observeRoute";
import { mountBadge, unmountBadge } from "./overlay/mount";

const isExtensionContextValid = (): boolean => Boolean(chrome.runtime?.id);

const adapter = pickAdapter(location.host);
if (!adapter) {
  // Shouldn't happen in practice: the manifest's `matches` now lists the
  // exact apex hosts the adapters accept. This branch exists only as a
  // defensive bail-out if the two ever drift.
  console.debug("[Qualty] No adapter for host", location.host);
} else {
  let unsubscribe: (() => void) | null = null;
  let warnedAboutInvalidation = false;

  const teardownOnInvalidation = (): void => {
    if (warnedAboutInvalidation) return;
    warnedAboutInvalidation = true;
    console.debug("[Qualty] Extension context invalidated — tab reload required to re-enable the badge");
    unsubscribe?.();
    unsubscribe = null;
  };

  unsubscribe = onRouteOrDomChange(() => {
    if (!isExtensionContextValid()) {
      teardownOnInvalidation();
      return;
    }
    const address = adapter.detectAddress(new URL(location.href), document);
    if (!address) {
      unmountBadge();
      return;
    }
    const anchor = adapter.resolveAnchor(document);
    if (!anchor) return; // Anchor not in DOM yet — the observer will fire again.
    mountBadge(address, anchor).catch((err: unknown) => {
      // Swallow the context-invalidated error silently; it fires on every
      // mutation after an extension reload until the tab is reloaded. Any
      // other error deserves a single warn.
      if (!isExtensionContextValid()) {
        teardownOnInvalidation();
        return;
      }
      console.warn("[Qualty] Failed to mount badge", err);
    });
  });
}
