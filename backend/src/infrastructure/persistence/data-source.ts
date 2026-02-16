import 'reflect-metadata';
import '../../utils/load-env';

import { DataSource } from 'typeorm';

import { buildTypeOrmOptions } from './typeorm.config';

export const appDataSource = new DataSource(
  buildTypeOrmOptions({
    migrationsRun: false,
  }),
);

export default appDataSource;
