import './src/utils/load-env';

import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/**/schema.ts',
  out: './drizzle',
  casing: 'snake_case',
  dbCredentials: {
    host: process.env.DB_HOST ?? 'localhost',
    port: Number(process.env.DB_PORT) || 5432,
    user: process.env.DB_USER_NAME!,
    password: process.env.DB_USER_PASSWORD!,
    database: process.env.DB_NAME ?? `${process.env.DB_NAME_PREFIX ?? 'qualty'}-dev`,
  },
});
