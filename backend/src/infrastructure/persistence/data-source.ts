import 'reflect-metadata';
import '../../utils/load-env';

import { DataSource } from 'typeorm';

import { buildTypeOrmOptions } from './typeorm.config';

// CLI-only data source used by TypeORM migration commands (generate, run, revert).
// This file is NOT imported by the app — only by the TypeORM CLI.
const appDataSource = new DataSource(
  buildTypeOrmOptions({
    migrationsRun: false,
  }),
);

export default appDataSource;
