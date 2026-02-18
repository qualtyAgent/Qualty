import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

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
});
