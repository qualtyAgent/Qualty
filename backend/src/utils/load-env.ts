/**
 * Side-effect module — imported in `main.ts` to load `.env` and `.env.local`
 * files before NestJS boots. Searches backend/ first, then monorepo root,
 * then CWD. `.env.local` overrides `.env` values (useful for per-developer secrets).
 *
 * @module
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import dotenv from 'dotenv';

// Resolve env files relative to this backend package (works in both src/ and dist/).
const BACKEND_ROOT = resolve(__dirname, '../..');
const BACKEND_ENV = resolve(BACKEND_ROOT, '.env');
const BACKEND_ENV_LOCAL = resolve(BACKEND_ROOT, '.env.local');

// Monorepo root is one level above the backend package.
const MONOREPO_ROOT = resolve(BACKEND_ROOT, '..');
const MONOREPO_ENV = resolve(MONOREPO_ROOT, '.env');
const MONOREPO_ENV_LOCAL = resolve(MONOREPO_ROOT, '.env.local');

// Fallback for unusual launch contexts where the process CWD is already backend/.
const CWD_ENV = resolve(process.cwd(), '.env');
const CWD_ENV_LOCAL = resolve(process.cwd(), '.env.local');

// Check backend/ first, then monorepo root, then CWD.
const envCandidates = [BACKEND_ENV, MONOREPO_ENV, CWD_ENV];
const envLocalCandidates = [BACKEND_ENV_LOCAL, MONOREPO_ENV_LOCAL, CWD_ENV_LOCAL];

for (const envPath of envCandidates) {
  if (!existsSync(envPath)) continue;
  dotenv.config({ path: envPath });
  break;
}

for (const envPath of envLocalCandidates) {
  if (!existsSync(envPath)) continue;
  dotenv.config({ path: envPath, override: true });
  break;
}
