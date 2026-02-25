import { join } from 'node:path';

import { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { DataSourceOptions } from 'typeorm';
import { SnakeNamingStrategy } from 'typeorm-naming-strategies';

import { ClaimEntity } from './entities/claim.entity';
import { ClaimVerdictEntity } from './entities/claim-verdict.entity';
import { TokenEntity } from './entities/token.entity';
import { VerificationEntity } from './entities/verification.entity';

const DEFAULT_DB_PORT = 5432;
const DEFAULT_DB_POOL_MAX = 20;

interface TypeOrmOptionOverrides {
  migrationsRun?: boolean;
}

const parseInteger = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const getMigrationsPath = (): string => join(__dirname, 'migrations/*{.ts,.js}');

export const buildTypeOrmOptions = (overrides: TypeOrmOptionOverrides = {}): DataSourceOptions => ({
  type: 'postgres',
  host: process.env.DB_HOST ?? 'localhost',
  port: parseInteger(process.env.DB_PORT, DEFAULT_DB_PORT),
  username: process.env.DB_USER_NAME ?? process.env.DB_USERNAME ?? 'postgres',
  password: String(process.env.DB_USER_PASSWORD ?? process.env.DB_PASSWORD ?? 'postgres'),
  // DB_NAME is set explicitly by docker-compose in prod. In local dev it's
  // not set, so we construct it from DB_NAME_PREFIX (defaults to "qualty-dev").
  database: process.env.DB_NAME ?? `${process.env.DB_NAME_PREFIX ?? 'qualty'}-dev`,
  namingStrategy: new SnakeNamingStrategy(),
  logging: process.env.DB_LOGGING === 'true',
  entities: [TokenEntity, VerificationEntity, ClaimEntity, ClaimVerdictEntity],
  migrations: [getMigrationsPath()],
  migrationsTableName: process.env.DB_MIGRATIONS_TABLE ?? 'migrations',
  migrationsRun: overrides.migrationsRun ?? process.env.RUN_DB_MIGRATIONS === 'true',
  synchronize: false,
  extra: {
    max: parseInteger(process.env.DB_POOL_MAX, DEFAULT_DB_POOL_MAX),
  },
});

export const buildTypeOrmModuleOptions = (): TypeOrmModuleOptions => buildTypeOrmOptions() as TypeOrmModuleOptions;
