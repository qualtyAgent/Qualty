import path from "node:path";
import { fileURLToPath } from "node:url";

import { crx } from "@crxjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import manifest from "./manifest.config";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Vite config for the MV3 browser extension.
 *
 * `@crxjs/vite-plugin` generates `manifest.json` from `manifest.config.ts`, wires up
 * HMR for content scripts, and emits a folder under `dist/` that Chrome can load via
 * "Load unpacked".
 *
 * Tailwind v4 is compiled into a single stylesheet that the content script pulls into
 * its Shadow DOM at mount time (so the DEX page's global CSS can't bleed in).
 */
export default defineConfig({
  plugins: [react(), tailwindcss(), crx({ manifest })],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  build: {
    // The extension is never shipped as a website — source maps help the reviewer at
    // the Chrome Web Store and make debugging a loaded-unpacked build much easier.
    sourcemap: true,
    rollupOptions: {
      // The Tailwind stylesheet must be an emitted asset the content script can fetch
      // via `chrome.runtime.getURL()` at runtime. Listing it as an `input` forces
      // Rollup to emit it with a stable name even though no ES module imports it.
      input: {
        tailwind: path.resolve(__dirname, "src/styles/tailwind.css"),
      },
      output: {
        // Keep tailwind.css unhashed so the content script can fetch it via
        // `chrome.runtime.getURL("assets/tailwind.css")` without needing a manifest.
        // Everything else keeps its content hash.
        assetFileNames: (assetInfo) => {
          const originalName = assetInfo.names?.[0] ?? "";
          if (originalName === "tailwind.css") return "assets/tailwind.css";
          return "assets/[name]-[hash][extname]";
        },
      },
    },
  },
  server: {
    port: 5174,
    strictPort: true,
  },
});
