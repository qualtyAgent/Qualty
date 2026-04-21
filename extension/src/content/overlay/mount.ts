import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

import type { ResolvedAnchor } from "../adapters/types";
import { QualtyBadge } from "./QualtyBadge";

/**
 * Shadow-DOM overlay mounting.
 *
 * We attach a single `<div id="qualty-root">` host as a child of the DEX anchor.
 * That host gets an open Shadow DOM, and we inject the extension's compiled
 * Tailwind stylesheet into it so the DEX page's global CSS can neither style nor
 * be styled by our components.
 *
 * `mountBadge` is idempotent — calling it with the same `address` and anchor is
 * a no-op; calling it with a new address updates the React root in place.
 */

const HOST_ID = "qualty-root";
const STYLESHEET_PATH = "tailwind.css";

interface MountState {
  hostElement: HTMLElement;
  shadowRoot: ShadowRoot;
  appRoot: Root;
  currentAddress: string | null;
  /** URL to the logo asset, fetched once and reused on remounts. */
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

const createHost = (): HTMLElement => {
  const host = document.createElement("div");
  host.id = HOST_ID;
  host.style.display = "inline-flex";
  host.style.verticalAlign = "middle";
  host.style.margin = "0 4px";
  return host;
};

const attachHostToAnchor = (host: HTMLElement, anchor: ResolvedAnchor): void => {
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

/**
 * Mount (or update) the Qualty badge at the given anchor for the given mint.
 *
 * If the host element was previously mounted to a different parent, it's
 * reparented rather than recreated — that way the React root's state (open/closed
 * hover, in-flight fetch) survives SPA anchor moves.
 */
export const mountBadge = async (address: string, anchor: ResolvedAnchor): Promise<void> => {
  if (!state) {
    const hostElement = createHost();
    const shadowRoot = hostElement.attachShadow({ mode: "open" });
    await loadStylesheet(shadowRoot);
    const container = document.createElement("div");
    shadowRoot.appendChild(container);
    const iconUrl = chrome.runtime.getURL("icons/icon-48.png");
    const appRoot = createRoot(container);
    state = { hostElement, shadowRoot, appRoot, currentAddress: null, iconUrl };
  }

  attachHostToAnchor(state.hostElement, anchor);

  if (state.currentAddress !== address) {
    state.currentAddress = address;
    state.appRoot.render(createElement(QualtyBadge, { address, iconUrl: state.iconUrl }));
  }
};

/** Remove the overlay entirely. Called when the adapter can no longer detect a mint. */
export const unmountBadge = (): void => {
  if (!state) return;
  state.appRoot.unmount();
  state.hostElement.remove();
  state = null;
};
