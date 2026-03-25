/**
 * Backend ESLint configuration (NestJS + TypeScript).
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

import { fixupConfigRules, fixupPluginRules } from '@eslint/compat';
import { FlatCompat } from '@eslint/eslintrc';
import js from '@eslint/js';
import typescriptEslintPlugin from '@typescript-eslint/eslint-plugin';
import tsParser from '@typescript-eslint/parser';
import simpleImportSort from 'eslint-plugin-simple-import-sort';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
   * - `dist/` — compiled output
   * - `migrations/` — auto-generated TypeORM SQL, not hand-written code
   * - `tests/` — tested separately, different style rules apply
   */
  globalIgnores(['**/node_modules', '**/dist', '**/migrations-archive', '**/tests', 'eslint.config.mjs']),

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
        'plugin:@typescript-eslint/recommended',
        'plugin:promise/recommended',
        'plugin:prettier/recommended',
      ),
    ),

    /**
     * Register plugins so their rules are available in the `rules` section.
     * `fixupPluginRules` patches legacy plugins for flat config compatibility.
     *
     * Plugins from the `extends` above (promise, prettier, security) are
     * auto-registered — only plugins with custom rule overrides need to be here.
     */
    plugins: {
      '@typescript-eslint': fixupPluginRules(typescriptEslintPlugin),
      'simple-import-sort': simpleImportSort,
    },

    // Only lint TypeScript files — JS files in this package are config files (eslint, jest)
    files: ['**/*.ts'],

    languageOptions: {
      /** Node.js globals (process, __dirname, Buffer, etc.) — no browser globals needed */
      globals: globals.node,
      /** TypeScript parser so ESLint understands TS syntax (decorators, generics, etc.) */
      parser: tsParser,
      /** ES2022 — enables top-level await, private class fields, etc. */
      ecmaVersion: 2022,
      sourceType: 'module',
    },

    rules: {
      /**
       * Enforce 120-char line width — matches the frontend and Prettier's printWidth.
       * Prettier handles most line breaks, but `max-len` catches edge cases
       * Prettier can't fix (e.g. long strings, long URLs in comments).
       */
      'max-len': ['error', { code: 120 }],

      /**
       * Allow `any` — the codebase uses it intentionally for external API responses,
       * dynamic object shapes, and NestJS decorator metadata where strict typing
       * adds complexity without safety.
       */
      '@typescript-eslint/no-explicit-any': 'off',

      /**
       * Require explicit return types on exported functions. This makes the public API
       * of each module self-documenting — callers see the return type in IDE tooltips
       * without needing to read the implementation. Internal functions can still use
       * type inference.
       */
      '@typescript-eslint/explicit-module-boundary-types': 'error',

      /**
       * Auto-sort import statements into consistent groups:
       * 1. Side-effect imports (`import './setup'`)
       * 2. External packages (`import { Injectable } from '@nestjs/common'`)
       * 3. Internal aliases / relative imports
       *
       * Auto-fixable — `eslint --fix` reorders them on save or commit.
       */
      'simple-import-sort/imports': 'error',

      /**
       * Run Prettier as an ESLint rule. Any formatting deviation shows as a lint error,
       * and `eslint --fix` auto-formats the file. `endOfLine: 'auto'` prevents
       * line-ending conflicts between macOS (LF) and Windows (CRLF).
       */
      'prettier/prettier': [
        'error',
        {
          endOfLine: 'auto',
        },
      ],
    },
  },
]);
