/**
 * @module Langfuse NestJS module.
 *
 * Provides the shared {@link LangfuseClientService} for LLM trace visualization.
 * Import once in `AppModule` via `LangfuseModule.forRoot()` — the `global: true`
 * flag makes the client injectable anywhere without re-importing.
 */

import { DynamicModule, Module } from '@nestjs/common';

import { LangfuseClientService } from './langfuse-client.service';

@Module({})
export class LangfuseModule {
  /**
   * Initializes the shared Langfuse client connection.
   * Call once in `AppModule`. Marked `global: true` so any module can
   * inject {@link LangfuseClientService} without importing this module again.
   */
  static forRoot(): DynamicModule {
    return {
      module: LangfuseModule,
      global: true,
      providers: [LangfuseClientService],
      exports: [LangfuseClientService],
    };
  }
}
