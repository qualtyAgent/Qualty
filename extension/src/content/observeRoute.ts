/**
 * Detect SPA route changes and DOM mutations that might affect the Qualty badge.
 *
 * Every supported DEX is a single-page app — `location.href` changes via
 * `history.pushState` without a full page reload, and the token header may
 * be replaced mid-navigation. This module wires up:
 *
 * - `pushState` / `replaceState` monkey-patches + `popstate` listener → URL changes
 * - A `MutationObserver` on `document.documentElement` → DOM churn (new anchor,
 *   removed anchor, pane swap)
 *
 * Both fire a throttled callback. Throttling is important because SPAs can emit
 * dozens of mutations for a single logical nav.
 */

const URL_CHANGE_EVENT = "qualty:url-change";

let routeListenerInstalled = false;

const installRouteListener = (): void => {
  if (routeListenerInstalled) return;
  routeListenerInstalled = true;

  const fireUrlChange = (): void => {
    window.dispatchEvent(new CustomEvent(URL_CHANGE_EVENT));
  };

  const originalPushState = history.pushState.bind(history);
  const originalReplaceState = history.replaceState.bind(history);

  history.pushState = (...args: Parameters<typeof history.pushState>): void => {
    originalPushState(...args);
    fireUrlChange();
  };
  history.replaceState = (...args: Parameters<typeof history.replaceState>): void => {
    originalReplaceState(...args);
    fireUrlChange();
  };

  window.addEventListener("popstate", fireUrlChange);
};

/**
 * Register a throttled callback that fires whenever the URL changes OR the DOM
 * mutates in a way that could affect badge placement. Returns an unsubscribe fn.
 *
 * The callback also fires immediately on registration so the first paint is
 * handled without waiting for a mutation.
 */
export const onRouteOrDomChange = (callback: () => void, throttleMs = 250): (() => void) => {
  installRouteListener();

  let pending = false;
  const run = (): void => {
    if (pending) return;
    pending = true;
    setTimeout(() => {
      pending = false;
      callback();
    }, throttleMs);
  };

  window.addEventListener(URL_CHANGE_EVENT, run);

  const observer = new MutationObserver(run);
  observer.observe(document.documentElement, { childList: true, subtree: true });

  // Initial fire — content script loads at `document_idle`, by which point the
  // page's initial HTML is usually in place but the SPA may still be hydrating.
  run();

  return () => {
    window.removeEventListener(URL_CHANGE_EVENT, run);
    observer.disconnect();
  };
};
