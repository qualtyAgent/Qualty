import { Module } from '@nestjs/common';

import { ValkeyService } from './valkey.service';

/**
 * Infrastructure module for the shared Valkey (Redis-compatible) client.
 *
 * Provides {@link ValkeyService} for app-level cache operations (pipeline
 * tracking, future caching needs). This is separate from BullMQ's internal
 * connections — BullMQ manages its own Redis connections via `BullModule.forRoot()`.
 *
 * Import this module wherever you need direct Valkey access. Currently used by
 * `VerificationPipelineModule` for pipeline-running locks.
 */
@Module({
  providers: [ValkeyService],
  exports: [ValkeyService],
})
export class ValkeyModule {}
