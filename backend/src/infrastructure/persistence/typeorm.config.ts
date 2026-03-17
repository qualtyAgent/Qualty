import { join } from 'node:path';

import { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { DataSourceOptions } from 'typeorm';
import { SnakeNamingStrategy } from 'typeorm-naming-strategies';

import { ClaimEntity } from '../../claim/claim.entity';
import { ClaimVerdictEntity } from '../../claim/claim-verdict.entity';
import { CONFIG } from '../../config';
import { MonitorDailyStatsEntity } from '../../monitor/monitor-daily-stats.entity';
import { MonitorTokenStatusEntity } from '../../monitor/monitor-token-status.entity';
import { SprintEntity } from '../../sprinter/sprint.entity';
import { TokenEntity } from '../../token/token.entity';
import { VerificationEntity } from '../../verification/verification.entity';

interface TypeOrmOptionOverrides {
  migrationsRun?: boolean;
}

const getMigrationsPath = (): string => join(__dirname, 'migrations/*{.ts,.js}');

export const buildTypeOrmOptions = (overrides: TypeOrmOptionOverrides = {}): DataSourceOptions => {
  const { db } = CONFIG;
  return {
    type: 'postgres',
    host: db.host,
    port: db.port,
    username: db.username,
    password: db.password,
    database: db.database,
    namingStrategy: new SnakeNamingStrategy(),
    logging: db.logging,
    entities: [
      TokenEntity,
      VerificationEntity,
      ClaimEntity,
      ClaimVerdictEntity,
      SprintEntity,
      MonitorTokenStatusEntity,
      MonitorDailyStatsEntity,
    ],
    migrations: [getMigrationsPath()],
    migrationsTableName: db.migrationsTable,
    migrationsRun: overrides.migrationsRun ?? db.runMigrations,
    migrationsTransactionMode: 'each',
    synchronize: false,
    extra: {
      max: db.poolMax,
    },
  };
};

export const buildTypeOrmModuleOptions = (): TypeOrmModuleOptions => ({
  ...(buildTypeOrmOptions() as TypeOrmModuleOptions),
  // Disable NestJS's default retry loop (10 attempts / 3s each). The DB is
  // either up or it isn't — retrying just delays the inevitable crash and
  // makes dev server startup confusing. Runtime reconnection is handled by
  // the pg connection pool, not this setting.
  retryAttempts: 0,
});
