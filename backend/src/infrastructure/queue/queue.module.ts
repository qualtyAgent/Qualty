import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { ValkeyService } from './valkey.service';

/** BullMQ queue name for browser verification jobs. */
export const VERIFICATION_QUEUE = 'verification';

/**
 * Configures BullMQ with a Valkey connection and registers the
 * verification queue. Also provides {@link ValkeyService} for
 * non-BullMQ operations (pipeline tracking keys).
 */
@Module({
  imports: [
    // Connect BullMQ to Valkey using the same env vars as ValkeyService
    BullModule.forRoot({
      connection: {
        host: process.env.VALKEY_HOST ?? 'localhost',
        port: Number.parseInt(process.env.VALKEY_PORT ?? '6379', 10),
        password: process.env.VALKEY_PASSWORD || undefined,
      },
    }),
    // Register the verification queue so it can be injected with @InjectQueue
    BullModule.registerQueue({ name: VERIFICATION_QUEUE }),
  ],
  providers: [ValkeyService],
  exports: [BullModule, ValkeyService],
})
export class QueueModule {}
