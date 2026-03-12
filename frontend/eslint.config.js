/**
 * Frontend ESLint configuration (React + TypeScript + Vite).
 *
 * Uses the ESLint 9 **flat config** format (`defineConfig` + `globalIgnores`).
 * Flat config is ESLint 9's replacement for `.eslintrc` — instead of nesting
 * `extends` and `overrides`, you export an array of config objects that are
 * merged top-to-bottom.
 *
 * Many popular plugins (e.g. `@typescript-eslint`, `prettier`, `promise`) still
 * ship configs in the old `.eslintrc` format. `FlatCompat` from `@eslint/eslintrc`
 * bridges those legacy `plugin:X/recommended` configs into flat config.
 * `fixupConfigRules` and `fixupPluginRules` from `@eslint/compat` patch legacy
 * plugin objects so they work with flat config's rule resolution.
 *
 * @see https://eslint.org/docs/latest/use/configure/configuration-files
 */

import { defineConfig, globalIgnores } from "eslint/config";
import { fixupConfigRules, fixupPluginRules } from "@eslint/compat";
import typescriptEslintPlugin from "@typescript-eslint/eslint-plugin";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import simpleImportSort from "eslint-plugin-simple-import-sort";
import globals from "globals";
import tsParser from "@typescript-eslint/parser";
import path from "node:path";
import { fileURLToPath } from "node:url";
import js from "@eslint/js";
import { FlatCompat } from "@eslint/eslintrc";

// __dirname isn't available in ESM — recreate it from import.meta.url
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * FlatCompat lets us use legacy "extends" style configs
 * (e.g. `plugin:@typescript-eslint/recommended`) inside the new flat config format.
 * It needs `baseDirectory` so it can resolve plugin packages from this folder's node_modules.
 */
const compat = new FlatCompat({
  baseDirectory: __dirname,
  recommendedConfig: js.configs.recommended,
  allConfig: js.configs.all,
});

export default defineConfig([
  /**
   * Folders and files ESLint should never touch.
   * - `dist/` — Vite build output
   * - `eslint.config.js` — this file itself (plain JS, not TS)
   */
  globalIgnores(["**/node_modules", "**/dist", "eslint.config.js", "src/routeTree.gen.ts"]),

  {
    /**
     * Legacy plugin configs bridged into flat config via FlatCompat:
     *
     * - `@typescript-eslint/recommended` — core TS rules: no-unused-vars,
     *   no-explicit-any, consistent type imports, etc.
     * - `promise/recommended` — catches common promise mistakes: missing .catch(),
     *   forgetting to return inside .then(), nesting promises unnecessarily
     * - `prettier/recommended` — two things in one: (1) disables all ESLint rules
     *   that conflict with Prettier formatting (via eslint-config-prettier), and
     *   (2) runs Prettier as an ESLint rule so `eslint --fix` also formats code
     */
    extends: fixupConfigRules(
      compat.extends(
        "plugin:@typescript-eslint/recommended",
        "plugin:promise/recommended",
        "plugin:prettier/recommended",
      ),
    ),

    /**
     * Register plugins so their rules are available in the `rules` section.
     * `fixupPluginRules` patches legacy plugins for flat config compatibility.
     *
     * - `react-hooks` — enforces the Rules of Hooks (no hooks in conditions/loops)
     *   and warns about missing dependencies in useEffect/useMemo/useCallback
     * - `react-refresh` — ensures components are exported in a way that supports
     *   Vite's hot module replacement (HMR) without full page reloads
     * - `simple-import-sort` — auto-sorts import statements into consistent groups
     */
    plugins: {
      "@typescript-eslint": fixupPluginRules(typescriptEslintPlugin),
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
      "simple-import-sort": simpleImportSort,
    },

    // Only lint TypeScript and TSX files — JS files are config files (vite, eslint)
    files: ["**/*.{ts,tsx}"],

    languageOptions: {
      /** Browser globals (window, document, fetch, etc.) — no Node globals needed */
      globals: globals.browser,
      /** TypeScript parser so ESLint understands TS/TSX syntax (generics, JSX, etc.) */
      parser: tsParser,
      /** ES2020 — matches the Vite/tsconfig target for broad browser compatibility */
      ecmaVersion: 2020,
      sourceType: "module",
    },

    rules: {
      /**
       * React hooks rules — spreads `recommended.rules` which includes:
       * - `rules-of-hooks` (error) — hooks must be called at the top level,
       *   never inside conditions, loops, or nested functions
       * - `exhaustive-deps` (warn) — dependency arrays in useEffect/useMemo/useCallback
       *   must include all referenced variables
       */
      ...reactHooks.configs.recommended.rules,

      /**
       * Warn when components aren't exported in a way that supports Vite's
       * React Fast Refresh (HMR). `allowConstantExport: true` allows
       * `export const Foo = ...` alongside the component — needed for exporting
       * constants or types from the same file as a component.
       */
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],

      /**
       * Require explicit return types on exported functions. This makes the public API
       * of each module self-documenting — callers see the return type in IDE tooltips
       * without needing to read the implementation. Internal functions can still use
       * type inference.
       */
      "@typescript-eslint/explicit-module-boundary-types": "error",

      /**
       * Enforce 120-char line width — matches the backend and Prettier's printWidth.
       * Prettier handles most line breaks, but `max-len` catches edge cases
       * Prettier can't fix (e.g. long strings, long URLs in comments).
       */
      "max-len": ["error", { code: 120 }],

      /**
       * Allow `any` — used intentionally for external API response types and
       * callback parameters where strict typing adds noise without safety.
       */
      "@typescript-eslint/no-explicit-any": "off",

      /**
       * Auto-sort import statements into consistent groups:
       * 1. Side-effect imports (`import './index.css'`)
       * 2. External packages (`import { useState } from 'react'`)
       * 3. Internal aliases / relative imports
       *
       * Auto-fixable — `eslint --fix` reorders them on save or commit.
       */
      "simple-import-sort/imports": "error",

      /**
       * Run Prettier as an ESLint rule. Any formatting deviation shows as a lint error,
       * and `eslint --fix` auto-formats the file. `endOfLine: 'auto'` prevents
       * line-ending conflicts between macOS (LF) and Windows (CRLF).
       */
      "prettier/prettier": ["error", { endOfLine: "auto" }],
    },
  },
]);
