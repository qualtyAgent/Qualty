import { defineManifest } from "@crxjs/vite-plugin";

/**
 * MV3 manifest for the Qualty extension.
 *
 * - `content_scripts.matches` lists the supported DEX origins. The same content script
 *   loads on every match; it picks a DEX-specific adapter based on `location.host`.
 * - `host_permissions` lets the background service worker fetch the Qualty public API
 *   without CORS (MV3 service workers bypass CORS for hosts listed here). Production
 *   ships `qualty.io` only; the dev server host is injected during `vite dev` so the
 *   Chrome Web Store listing doesn't declare a permission users can't see a use for.
 * - `web_accessible_resources` exposes the compiled Tailwind stylesheet and the logo
 *   to the content script so they can be injected into the Shadow DOM.
 */
const isDev = process.env.NODE_ENV !== "production";

export default defineManifest({
  manifest_version: 3,
  name: "Qualty",
  description: "Shows Qualty scan results right on your favourite Solana DEX.",
  version: "0.1.0",
  action: {
    default_title: "Qualty",
    default_popup: "src/popup/index.html",
  },
  icons: {
    "16": "icons/icon-16.png",
    "32": "icons/icon-32.png",
    "48": "icons/icon-48.png",
    "128": "icons/icon-128.png",
  },
  background: {
    service_worker: "src/background/service-worker.ts",
    type: "module",
  },
  content_scripts: [
    {
      matches: [
        "https://pump.fun/*",
        "https://*.pump.fun/*",
        "https://dexscreener.com/*",
        "https://*.dexscreener.com/*",
        "https://axiom.trade/*",
        "https://*.axiom.trade/*",
        "https://gmgn.ai/*",
        "https://*.gmgn.ai/*",
        "https://padre.gg/*",
        "https://*.padre.gg/*",
      ],
      js: ["src/content/index.ts"],
      run_at: "document_idle",
    },
  ],
  host_permissions: isDev ? ["https://qualty.io/*", "http://localhost:3000/*"] : ["https://qualty.io/*"],
  permissions: [],
  web_accessible_resources: [
    {
      resources: ["assets/*", "icons/*", "images/*"],
      matches: ["<all_urls>"],
    },
  ],
});
