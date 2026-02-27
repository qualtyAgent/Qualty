import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { CONFIG } from '../../config';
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
    // Connect BullMQ to Valkey using the same config as ValkeyService
    BullModule.forRoot({
      connection: {
        host: CONFIG.valkey.host,
        port: CONFIG.valkey.port,
        password: CONFIG.valkey.password,
      },
    }),
    // Register the verification queue so it can be injected with @InjectQueue
    BullModule.registerQueue({ name: VERIFICATION_QUEUE }),
  ],
  providers: [ValkeyService],
  exports: [BullModule, ValkeyService],
})
export class QueueModule {}
