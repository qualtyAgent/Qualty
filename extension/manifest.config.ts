import { defineManifest } from "@crxjs/vite-plugin";

/**
 * MV3 manifest for the Qualty extension.
 *
 * - `content_scripts.matches` is scoped to the exact apex hosts + token-route
 *   prefixes each adapter supports. Unrelated subdomains (marketing sites,
 *   dev environments under `*.pump.fun` etc.) and non-token routes (feeds,
 *   profile pages, landing pages) are intentionally excluded so the heavy
 *   observer + DOM-scan path never runs there.
 * - `host_permissions` lets the background service worker fetch the Qualty public API
 *   without CORS (MV3 service workers bypass CORS for hosts listed here). Production
 *   ships `qualty.io` only; the dev server host is injected during `vite dev` so the
 *   Chrome Web Store listing doesn't declare a permission users can't see a use for.
 * - `web_accessible_resources` is locked to the DEX apex origins. Chrome's
 *   MV3 validator only accepts origin-level match patterns here (path-scoped
 *   patterns like `/coin/*` are rejected at manifest-load with "Invalid match
 *   pattern"), so this layer is broader than the content-script gate. It
 *   still stops arbitrary third-party sites from probing for the extension's
 *   bundled asset URLs, which is the intended fingerprinting defense.
 */
const isDev = process.env.NODE_ENV !== "production";
/**
 * Build-time opt-in for Firefox. Firefox does not enable MV3
 * `background.service_worker` by default, so Firefox-targeted builds emit
 * `background.scripts` instead. Set `TARGET_BROWSER=firefox npm run build`
 * for local testing on Firefox; default builds remain Chrome/Chromium.
 */
const isFirefox = process.env.TARGET_BROWSER === "firefox";

/**
 * Supported token-detail routes. MUST stay in sync with the URL gates in each
 * `src/content/adapters/*.ts`. If these drift, the content script will either
 * load on unsupported pages (too broad) or fail to mount on supported ones
 * (too narrow).
 */
const SUPPORTED_ROUTES = [
  "https://pump.fun/coin/*",
  "https://dexscreener.com/solana/*",
  "https://axiom.trade/meme/*",
  "https://axiom.trade/t/*",
  "https://axiom.trade/token/*",
  "https://gmgn.ai/sol/token/*",
  "https://trade.padre.gg/trade/*",
];

/**
 * Origin-level patterns for `web_accessible_resources.matches`.
 *
 * Chrome's MV3 manifest validator rejects path-scoped patterns (e.g.
 * `https://pump.fun/coin/*`) in `web_accessible_resources.matches` with
 * "Invalid match pattern" at load time — even though `content_scripts.matches`
 * accepts them. The web-accessible layer is only a fingerprinting guard
 * (preventing arbitrary pages from probing for our bundled CSS/icons to
 * detect an installed extension), not a runtime-scope control — so widening
 * to origin level is a compromise on mild fingerprinting defense, not on the
 * security surface that content-script gating already enforces.
 */
const SUPPORTED_ORIGINS = [
  "https://pump.fun/*",
  "https://dexscreener.com/*",
  "https://axiom.trade/*",
  "https://gmgn.ai/*",
  "https://trade.padre.gg/*",
];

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
  background: isFirefox
    ? { scripts: ["src/background/service-worker.ts"], type: "module" }
    : { service_worker: "src/background/service-worker.ts", type: "module" },
  content_scripts: [
    {
      matches: SUPPORTED_ROUTES,
      js: ["src/content/index.ts"],
      run_at: "document_idle",
    },
  ],
  host_permissions: isDev ? ["https://qualty.io/*", "http://localhost:3000/*"] : ["https://qualty.io/*"],
  permissions: [],
  web_accessible_resources: [
    {
      resources: ["assets/*", "icons/*", "images/*"],
      matches: SUPPORTED_ORIGINS,
    },
  ],
});
