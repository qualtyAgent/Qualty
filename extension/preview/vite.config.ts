import path from "node:path";
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Vite config for the local card preview.
 *
 * Separate from the extension build (which uses `@crxjs/vite-plugin`) so we
 * can run a plain React dev server with HMR on `localhost:5175` and iterate
 * on the overlay design without rebuilding the MV3 bundle or reloading Chrome.
 */
export default defineConfig({
  root: __dirname,
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "../src"),
    },
  },
  server: {
    port: 5175,
    strictPort: true,
    open: true,
  },
});
