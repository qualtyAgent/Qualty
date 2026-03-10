/**
 * @module sprinter/sprinter.module
 *
 * NestJS feature module for the Sprinter — fast website scanning for
 * CA presence and social link consistency. Imports TokenModule for
 * token metadata fetching, ValkeyModule for in-flight request tracking,
 * and registers SprintEntity for result caching.
 */

import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ValkeyModule } from '../infrastructure/valkey/valkey.module';
import { TokenModule } from '../token';
import { CrawlService } from './crawl.service';
import { SprintEntity } from './sprint.entity';
import { SprintRepository } from './sprint.repository';
import { SprinterController } from './sprinter.controller';
import { SprinterService } from './sprinter.service';

@Module({
  imports: [TokenModule, ValkeyModule, TypeOrmModule.forFeature([SprintEntity])],
  controllers: [SprinterController],
  providers: [CrawlService, SprinterService, SprintRepository],
  exports: [SprinterService],
})
export class SprinterModule {}
