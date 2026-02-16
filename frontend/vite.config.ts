import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // Register plugins:
  // - react() adds JSX/TSX support and fast refresh (instant UI updates on save)
  // - tailwindcss() processes Tailwind utility classes (replaces the old PostCSS setup)
  plugins: [react(), tailwindcss()],
});
