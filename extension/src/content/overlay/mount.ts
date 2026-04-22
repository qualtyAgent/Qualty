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
 * Both hosts attach open Shadow DOMs with the compiled Tailwind stylesheet so
 * the DEX page's CSS is isolated from our components and vice-versa.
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
  /** DOM node React portals the hover card into. */
  cardContainer: HTMLElement;
  currentAddress: string | null;
  iconUrl: string;
}

let state: MountState | null = null;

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

const createCardPortalHost = async (): Promise<HTMLElement> => {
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
  // Closed shadow root: DEX page JS can't `host.shadowRoot.querySelector(...)`
  // to introspect which token the user is viewing or read our rendered state.
  const shadow = host.attachShadow({ mode: "closed" });
  await loadStylesheet(shadow);
  const container = document.createElement("div");
  container.style.pointerEvents = "auto";
  shadow.appendChild(container);
  return container;
};

const attachHostToAnchor = (host: HTMLElement, anchor: ResolvedAnchor): void => {
  // Defensive dedupe: if some other `#qualty-root` element is in the DOM
  // (e.g. from an old SPA route, a Chrome extension hot-reload, or an SPA
  // that re-rendered an ancestor and somehow preserved a detached copy),
  // remove it so only this mount's host ever renders.
  for (const stale of document.querySelectorAll(`#${PILL_HOST_ID}`)) {
    if (stale !== host) stale.remove();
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
  if (!state) {
    const pillHost = createPillHost();
    // Closed shadow root: DEX page JS can't `host.shadowRoot.querySelector(...)`
    // to read our rendered state or simulate clicks on our pill.
    const pillShadow = pillHost.attachShadow({ mode: "closed" });
    await loadStylesheet(pillShadow);
    const pillContainer = document.createElement("div");
    pillShadow.appendChild(pillContainer);

    const cardContainer = await createCardPortalHost();
    const iconUrl = chrome.runtime.getURL("icons/icon-48.png");
    const pillRoot = createRoot(pillContainer);
    state = { pillHost, pillRoot, cardContainer, currentAddress: null, iconUrl };
  }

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
  if (!state) return;
  state.pillRoot.unmount();
  state.pillHost.remove();
  // Also tear down the portal host so we don't leak nodes on the DEX page.
  document.getElementById(CARD_HOST_ID)?.remove();
  state = null;
};
