import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import dotenv from 'dotenv';

// Resolve env files relative to this backend package (works in src/ and dist/).
const BACKEND_ROOT = resolve(__dirname, '../..');
const BACKEND_ENV = resolve(BACKEND_ROOT, '.env');
const BACKEND_ENV_LOCAL = resolve(BACKEND_ROOT, '.env.local');

// Fallback for unusual launch contexts where the process CWD is already backend/.
const CWD_ENV = resolve(process.cwd(), '.env');
const CWD_ENV_LOCAL = resolve(process.cwd(), '.env.local');

const envCandidates = [BACKEND_ENV, CWD_ENV];
const envLocalCandidates = [BACKEND_ENV_LOCAL, CWD_ENV_LOCAL];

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
