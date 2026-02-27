import 'reflect-metadata';

// Side-effect: config.ts imports load-env internally, ensuring .env / .env.local
// are loaded before buildTypeOrmOptions reads CONFIG values.
import '../../config';

import { DataSource } from 'typeorm';

import { buildTypeOrmOptions } from './typeorm.config';

const appDataSource = new DataSource(
  buildTypeOrmOptions({
    migrationsRun: false,
  }),
);

export default appDataSource;
