/**
 * ESLint flat config for the extension package.
 *
 * Mirrors `frontend/eslint.config.js` so that lint output, import sorting,
 * Prettier integration, and the "explicit return types on exports" rule are
 * identical across packages. The main differences from frontend:
 *
 * - Browser globals are the same, but the chrome.* API is typed via `@types/chrome`
 *   and doesn't need a dedicated globals group.
 * - TanStack-specific configs are not included (no routes, no query).
 */

import { FlatCompat } from "@eslint/eslintrc";
import { fixupConfigRules, fixupPluginRules } from "@eslint/compat";
import js from "@eslint/js";
import typescriptEslintPlugin from "@typescript-eslint/eslint-plugin";
import tsParser from "@typescript-eslint/parser";
import { defineConfig, globalIgnores } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import simpleImportSort from "eslint-plugin-simple-import-sort";
import globals from "globals";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
  recommendedConfig: js.configs.recommended,
  allConfig: js.configs.all,
});

export default defineConfig([
  globalIgnores(["**/node_modules", "**/dist", "eslint.config.js"]),

  {
    extends: fixupConfigRules(
      compat.extends(
        "plugin:@typescript-eslint/recommended",
        "plugin:promise/recommended",
        "plugin:prettier/recommended",
      ),
    ),

    plugins: {
      "@typescript-eslint": fixupPluginRules(typescriptEslintPlugin),
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
      "simple-import-sort": simpleImportSort,
    },

    files: ["**/*.{ts,tsx}"],

    languageOptions: {
      globals: { ...globals.browser, ...globals.serviceworker },
      parser: tsParser,
      ecmaVersion: 2020,
      sourceType: "module",
    },

    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "@typescript-eslint/explicit-module-boundary-types": "error",
      "max-len": ["error", { code: 120 }],
      "@typescript-eslint/no-explicit-any": "off",
      "simple-import-sort/imports": "error",
      "prettier/prettier": ["error", { endOfLine: "auto" }],
    },
  },
]);
