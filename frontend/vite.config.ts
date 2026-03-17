import path from "node:path";
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { playwright } from "@vitest/browser-playwright";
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

  // Vitest configuration — uses `projects` to run two environments from one `vitest run`.
  // Project 1 ("unit"): pure function tests + Zustand store tests run in Node (no DOM).
  // Project 2 ("browser"): hook + component tests run in real Chromium via Playwright.
  test: {
    coverage: {
      // Exclude pure presentational components (HTML templates with Tailwind, no logic)
      // and barrel re-exports from coverage reporting.
      exclude: [
        "src/features/verification/components/TokenCard.tsx",
        "src/features/verification/components/TwitterClaims.tsx",
        "src/features/verification/components/VerificationResultsPanel.tsx",
        "src/features/verification/components/SprintResultsPanel.tsx",
        "src/features/verification/components/ExportReportDialog.tsx",
        "src/features/verification/components/JobStatusCard.tsx",
        "src/features/verification/components/DrainerWarning.tsx",
        "src/features/verification/components/NoSocialsNotice.tsx",
        "src/features/dashboard/components/DashboardSurface.tsx",
        "src/features/verification/utils/reportImage.ts",
        "src/api/index.ts",
        "src/components/ui/**",
      ],
    },
    projects: [
      {
        // Project 1: Node environment — pure function tests + existing store tests
        resolve: { alias: { "@": path.resolve(__dirname, "src") } },
        test: {
          name: "unit",
          globals: true,
          environment: "node",
          include: ["tests/**/pure-*.test.ts", "tests/verification/store.test.ts"],
        },
      },
      {
        // Project 2: Browser Mode — hook tests + component integration tests
        resolve: { alias: { "@": path.resolve(__dirname, "src") } },
        // Pre-bundle CJS packages so Vite converts them to ESM with proper default exports.
        // Without this, `import ReactDOMClient from "react-dom/client"` fails in browser mode
        // because React 19's react-dom/client is CJS and has no ESM default export.
        optimizeDeps: {
          include: [
            "react",
            "react-dom/client",
            "react/jsx-runtime",
            "react/jsx-dev-runtime",
            "@tanstack/react-router",
            "@tanstack/react-query",
            "lucide-react",
            "radix-ui",
            "class-variance-authority",
            "clsx",
            "tailwind-merge",
          ],
        },
        test: {
          name: "browser",
          globals: true,
          setupFiles: ["vitest-browser-react", "./tests/setup.browser.ts"],
          include: ["tests/**/*.test.tsx", "tests/**/*.test.ts"],
          // Pure tests and store test are handled by the "unit" project above
          exclude: ["tests/**/pure-*.test.ts", "tests/verification/store.test.ts"],
          browser: {
            enabled: true,
            provider: playwright(),
            instances: [{ browser: "chromium", headless: true }],
          },
        },
      },
    ],
  },
});
