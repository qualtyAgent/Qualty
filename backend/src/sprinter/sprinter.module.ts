/**
 * @module sprinter/sprinter.module
 *
 * NestJS feature module for the Sprinter — fast website scanning for
 * CA presence and social link consistency. Imports TokenModule for
 * token metadata fetching and caching.
 */

import { Module } from '@nestjs/common';

import { TokenModule } from '../token';
import { SprinterController } from './sprinter.controller';
import { SprinterService } from './sprinter.service';

@Module({
  imports: [TokenModule],
  controllers: [SprinterController],
  providers: [SprinterService],
  exports: [SprinterService],
})
export class SprinterModule {}
