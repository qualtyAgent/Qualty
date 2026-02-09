// ============================================
// vite.config.ts — Vite build tool configuration
// ============================================
// Vite is the frontend build tool that:
// 1. Serves React files during development with hot reload
// 2. Bundles everything into optimized static files for production
//
// Key concept: During development, the React app runs on port 5173
// and the Express API runs on port 3000. The "proxy" setting below
// tells Vite to forward any /api/* requests to Express, so the
// frontend can call the API without CORS issues.

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  // Register plugins:
  // - react() adds JSX/TSX support and fast refresh (instant UI updates on save)
  // - tailwindcss() processes Tailwind utility classes (replaces the old PostCSS setup)
  plugins: [react(), tailwindcss()],

  // Tell Vite where to find the index.html entry point.
  // By default Vite looks in the project root, but our index.html
  // is inside the client/ folder.
  root: __dirname,

  // During development, proxy API requests to the Express backend.
  // Without this, fetch("/api/check/...") would hit Vite (port 5173)
  // instead of Express (port 3000) and return a 404.
  server: {
    port: 5173,
    proxy: {
      // Any request starting with /api/ gets forwarded to Express
      "/api": {
        target: "http://localhost:3000",
        // changeOrigin makes the request look like it came from localhost:3000
        // (some servers check the Origin header)
        changeOrigin: true,
      },
    },
  },

  // Production build settings
  build: {
    // Output the built files to client/dist/
    // Express will serve these in production
    outDir: "dist",
  },
});
