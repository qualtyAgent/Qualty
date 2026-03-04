// ============================================
// eslint.config.js — Frontend ESLint configuration
// ============================================
// Uses the ESLint 9 flat config format with defineConfig + globalIgnores.
// FlatCompat bridges legacy plugin configs (e.g. @typescript-eslint/recommended)
// into the new flat config format. React-specific plugins are registered directly.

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

// FlatCompat lets us use legacy "extends" style configs (plugin:@typescript-eslint/recommended)
// inside the new flat config format.
const compat = new FlatCompat({
  baseDirectory: __dirname,
  recommendedConfig: js.configs.recommended,
  allConfig: js.configs.all,
});

export default defineConfig([
  // Folders/files ESLint should never touch
  globalIgnores(["**/node_modules", "**/dist", "eslint.config.js"]),

  {
    // Bridge legacy plugin configs into flat config format.
    // prettier/recommended disables ESLint rules that conflict with Prettier,
    // then runs Prettier as an ESLint rule so lint:fix also formats.
    extends: fixupConfigRules(
      compat.extends("plugin:@typescript-eslint/recommended", "plugin:prettier/recommended"),
    ),

    // Register plugins so their rules are available
    plugins: {
      "@typescript-eslint": fixupPluginRules(typescriptEslintPlugin),
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
      "simple-import-sort": simpleImportSort,
    },

    // Only lint TypeScript and TSX files
    files: ["**/*.{ts,tsx}"],

    languageOptions: {
      // Browser globals (window, document, fetch, etc.) — no Node globals needed
      globals: globals.browser,
      // Use the TypeScript parser so ESLint understands TS/TSX syntax
      parser: tsParser,
      ecmaVersion: 2020,
      sourceType: "module",
    },

    rules: {
      // React hooks rules — enforce rules of hooks and exhaustive deps
      ...reactHooks.configs.recommended.rules,
      // Warn when components aren't exported in a way that supports fast refresh
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      // Require explicit return types on exported functions
      "@typescript-eslint/explicit-module-boundary-types": "error",
      // Match the backend's line length limit for consistency across the monorepo
      "max-len": ["error", { code: 120 }],
      // Allow `any` — used in several places for API responses
      "@typescript-eslint/no-explicit-any": "off",
      // Auto-sort import statements for consistent ordering
      "simple-import-sort/imports": "error",
      // Run Prettier as an ESLint rule — lint:fix also formats
      "prettier/prettier": ["error", { endOfLine: "auto" }],
    },
  },
]);
