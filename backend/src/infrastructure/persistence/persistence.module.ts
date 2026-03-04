import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { buildTypeOrmModuleOptions } from './typeorm.config';

/**
 * @module infrastructure/persistence
 *
 * Slim persistence module — just the TypeORM connection. All entities,
 * repositories, and services now live in their own feature modules
 * (token/, claim/, verification/).
 */
@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      useFactory: () => buildTypeOrmModuleOptions(),
    }),
  ],
})
export class PersistenceModule {}
