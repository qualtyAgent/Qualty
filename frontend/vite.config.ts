import path from "node:path";
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export default defineConfig({
  // Register plugins:
  // - tanstackRouter() enables file-based route codegen (`routeTree.gen.ts`)
  // - react() adds JSX/TSX support and fast refresh (instant UI updates on save)
  // - tailwindcss() processes Tailwind utility classes (replaces the old PostCSS setup)
  plugins: [tanstackRouter(), react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },

  // Vitest configuration — read natively from the Vite config, no separate file needed.
  // `globals: true` makes describe/test/expect available without imports (same API as Jest).
  test: {
    globals: true,
    environment: "node",
  },
});
