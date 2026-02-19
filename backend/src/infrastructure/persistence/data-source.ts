import 'reflect-metadata';
import '../../utils/load-env';

import { DataSource } from 'typeorm';

import { LearningEntity } from './entities/learning.entity';
import { buildTypeOrmOptions } from './typeorm.config';

// CLI-only data source used by TypeORM migration commands (generate, run, revert).
// Includes LearningEntity alongside the main entities so migration:generate
// can detect schema differences for the learnings table. At NestJS runtime,
// LearningEntity lives on its own named connection ('learnings') — this file
// is NOT imported by the app.
const baseOptions = buildTypeOrmOptions({
  migrationsRun: false,
});

const appDataSource = new DataSource({
  ...baseOptions,
  // Append LearningEntity so migrations cover the learnings table too.
  entities: [...((baseOptions.entities ?? []) as (typeof LearningEntity)[]), LearningEntity],
});

export default appDataSource;
