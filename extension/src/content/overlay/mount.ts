import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

import type { ResolvedAnchor } from "../adapters/types";
import { QualtyBadge } from "./QualtyBadge";

/**
 * Shadow-DOM overlay mounting.
 *
 * Two separate hosts:
 *
 * 1. `qualty-root` — the *pill* host, attached to the DEX's anchor element
 *    (inside whatever header/row the adapter picked). This inherits the DEX's
 *    local layout so the pill sits inline with their existing icons.
 *
 * 2. `qualty-card-portal` — the *hover card* host, attached to `document.body`.
 *    We move the card out of the DEX's DOM tree entirely so that page styles
 *    creating stacking contexts (transform / filter / will-change on pump.fun,
 *    dexscreener, etc.) can't trap the `position: fixed` card underneath their
 *    panels. React portals the card from `QualtyBadge` into this host.
 *
 * Both hosts attach closed Shadow DOMs with the compiled Tailwind stylesheet so
 * the DEX page's CSS (and its JS) can't reach into our components, and our
 * components can't leak styles back out onto the page.
 */

const PILL_HOST_ID = "qualty-root";
const CARD_HOST_ID = "qualty-card-portal";
const STYLESHEET_PATH = "tailwind.css";
const FONT_FAMILY_STACK = [
  "-apple-system",
  "BlinkMacSystemFont",
  "'Segoe UI'",
  "'SF Pro Text'",
  "'Inter'",
  "Roboto",
  "'Helvetica Neue'",
  "system-ui",
  "sans-serif",
].join(", ");

interface MountState {
  pillHost: HTMLElement;
  pillRoot: Root;
  /** Shadow-DOM host element appended to <body>. */
  cardHost: HTMLElement;
  /** DOM node React portals the hover card into (inside cardHost's shadow root). */
  cardContainer: HTMLElement;
  currentAddress: string | null;
  iconUrl: string;
}

let state: MountState | null = null;
/**
 * In-flight init, shared by any concurrent `mountBadge` callers. Without this,
 * two observer ticks arriving during the `await loadStylesheet(...)` pauses
 * would both see `state === null`, both create hosts, and the second overwrite
 * the first, leaking an orphan pill + card-portal pair on the page.
 */
let initPromise: Promise<unknown> | null = null;
/**
 * Set by `unmountBadge` to signal that any in-flight init should throw away
 * whatever it just built instead of assigning it to `state`.
 */
let teardownRequested = false;

const loadStylesheet = async (shadow: ShadowRoot): Promise<void> => {
  const url = chrome.runtime.getURL(`assets/${STYLESHEET_PATH}`);
  try {
    const response = await fetch(url);
    const css = await response.text();
    const styleEl = document.createElement("style");
    styleEl.textContent = css;
    shadow.appendChild(styleEl);
  } catch (err: unknown) {
    console.warn("[Qualty] Failed to load overlay stylesheet", err);
  }
};

const createPillHost = (): HTMLElement => {
  const host = document.createElement("div");
  host.id = PILL_HOST_ID;
  host.style.cssText = [
    "display: inline-flex !important",
    "align-items: center !important",
    "align-self: center !important",
    "flex: 0 0 auto !important",
    "width: auto !important",
    "height: auto !important",
    "vertical-align: middle !important",
    "margin: 0 !important",
    "padding: 0 !important",
    "line-height: 0 !important",
    `font-family: ${FONT_FAMILY_STACK} !important`,
  ].join(";");
  return host;
};

const createCardPortalHost = async (): Promise<{ host: HTMLElement; container: HTMLElement }> => {
  const host = document.createElement("div");
  host.id = CARD_HOST_ID;
  // The portal host sits directly under `<body>` so no DEX ancestor's
  // transform/filter can trap it. `pointer-events: none` on the host lets
  // clicks pass through the empty area around the card; the card itself
  // re-enables pointer events.
  host.style.cssText = [
    "position: fixed !important",
    "top: 0 !important",
    "left: 0 !important",
    "width: 0 !important",
    "height: 0 !important",
    "z-index: 2147483647 !important",
    "pointer-events: none !important",
    `font-family: ${FONT_FAMILY_STACK} !important`,
  ].join(";");
  document.body.appendChild(host);
  try {
    // Closed shadow root: DEX page JS can't `host.shadowRoot.querySelector(...)`
    // to introspect which token the user is viewing or read our rendered state.
    const shadow = host.attachShadow({ mode: "closed" });
    await loadStylesheet(shadow);
    const container = document.createElement("div");
    container.style.pointerEvents = "auto";
    shadow.appendChild(container);
    return { host, container };
  } catch (err) {
    host.remove();
    throw err;
  }
};

const initMountState = async (): Promise<MountState> => {
  const pillHost = createPillHost();
  try {
    // Closed shadow root: DEX page JS can't `host.shadowRoot.querySelector(...)`
    // to read our rendered state or simulate clicks on our pill.
    const pillShadow = pillHost.attachShadow({ mode: "closed" });
    await loadStylesheet(pillShadow);
    const pillContainer = document.createElement("div");
    pillShadow.appendChild(pillContainer);

    const { host: cardHost, container: cardContainer } = await createCardPortalHost();
    const iconUrl = chrome.runtime.getURL("icons/icon-48.png");
    const pillRoot = createRoot(pillContainer);
    return { pillHost, pillRoot, cardHost, cardContainer, currentAddress: null, iconUrl };
  } catch (err) {
    pillHost.remove();
    throw err;
  }
};

const destroyMountState = (s: MountState): void => {
  s.pillRoot.unmount();
  s.pillHost.remove();
  s.cardHost.remove();
};

const attachHostToAnchor = (host: HTMLElement, anchor: ResolvedAnchor): void => {
  // Defensive dedupe: remove any stray pill or card-portal hosts that aren't
  // part of the current mount (extension hot-reload, SPA ancestor re-render
  // that preserved a detached copy, orphans from a past init race, etc.).
  for (const stale of document.querySelectorAll(`#${PILL_HOST_ID}`)) {
    if (stale !== host) stale.remove();
  }
  const activeCardHost = state?.cardHost ?? null;
  for (const stale of document.querySelectorAll(`#${CARD_HOST_ID}`)) {
    if (stale !== activeCardHost) stale.remove();
  }

  if (host.parentElement === anchor.element && anchor.placement === "append-child") return;

  if (anchor.placement === "append-child") {
    anchor.element.appendChild(host);
    return;
  }
  if (anchor.placement === "before") {
    anchor.element.parentElement?.insertBefore(host, anchor.element);
    return;
  }
  if (anchor.placement === "after") {
    anchor.element.parentElement?.insertBefore(host, anchor.element.nextSibling);
  }
};

export const mountBadge = async (address: string, anchor: ResolvedAnchor): Promise<void> => {
  // Up to two attempts. The second handles the sequence:
  //   token-page mount → nav-away unmount (sets teardownRequested) →
  //   nav-back mount awaits the in-flight init, whose .then was already
  //   scheduled and will discard state. After the first await lands with
  //   state still null, the second iteration starts a fresh init with
  //   teardownRequested reset, guaranteeing the badge gets installed even
  //   if no further observer tick arrives on a now-stable page.
  for (let attempt = 0; attempt < 2 && !state; attempt++) {
    teardownRequested = false;
    if (!initPromise) {
      initPromise = initMountState()
        .then((newState) => {
          if (teardownRequested) {
            // `unmountBadge` was called while init was in flight; discard the
            // newly built state instead of installing it.
            destroyMountState(newState);
          } else {
            state = newState;
          }
          return null;
        })
        .finally(() => {
          initPromise = null;
        });
    }
    await initPromise;
  }
  // Still null only if the caller (unmountBadge) fired after our last
  // `teardownRequested = false` reset, in which case bailing is correct.
  if (!state) return;

  attachHostToAnchor(state.pillHost, anchor);

  if (state.currentAddress !== address) {
    state.currentAddress = address;
    state.pillRoot.render(
      createElement(QualtyBadge, {
        address,
        iconUrl: state.iconUrl,
        cardContainer: state.cardContainer,
      }),
    );
  }
};

export const unmountBadge = (): void => {
  // Signal to any in-flight init that its result should be thrown away.
  teardownRequested = true;
  if (!state) return;
  destroyMountState(state);
  state = null;
};
