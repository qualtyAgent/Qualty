// ============================================
// eslint.config.mjs — Backend ESLint configuration
// ============================================
// Uses the ESLint 9 flat config format with defineConfig + globalIgnores.
// FlatCompat bridges legacy plugin configs (e.g. @typescript-eslint/recommended)
// into the new flat config format.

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

// FlatCompat lets us use legacy "extends" style configs (plugin:@typescript-eslint/recommended)
// inside the new flat config format.
const compat = new FlatCompat({
  baseDirectory: __dirname,
  recommendedConfig: js.configs.recommended,
  allConfig: js.configs.all,
});

export default defineConfig([
  // Folders/files ESLint should never touch
  globalIgnores(['**/node_modules', '**/dist', '**/migrations', '**/tests', 'eslint.config.mjs']),

  {
    // Bridge legacy plugin configs into flat config format
    extends: fixupConfigRules(
      compat.extends(
        'plugin:@typescript-eslint/recommended',
        'plugin:promise/recommended',
        'plugin:prettier/recommended',
      ),
    ),

    // Register plugins so their rules are available
    plugins: {
      '@typescript-eslint': fixupPluginRules(typescriptEslintPlugin),
      'simple-import-sort': simpleImportSort,
    },

    // Only lint TypeScript files
    files: ['**/*.ts'],

    languageOptions: {
      // Node.js globals (process, __dirname, Buffer, etc.) — no browser globals needed
      globals: globals.node,
      // Use the TypeScript parser so ESLint understands TS syntax
      parser: tsParser,
      ecmaVersion: 2022,
      sourceType: 'module',
    },

    rules: {
      // Match the frontend's line length limit for consistency across the monorepo
      'max-len': ['error', { code: 120 }],
      // Allow `any` — the codebase uses it in several places for API responses
      '@typescript-eslint/no-explicit-any': 'off',
      // Require explicit return types on exported functions
      '@typescript-eslint/explicit-module-boundary-types': 'error',
      // Auto-sort import statements for consistent ordering
      'simple-import-sort/imports': 'error',
      // Run Prettier as an ESLint rule — lint:fix also formats
      'prettier/prettier': [
        'error',
        {
          endOfLine: 'auto',
        },
      ],
    },
  },
]);
