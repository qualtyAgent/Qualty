import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { CONFIG } from '../config';
import { TokenModule } from '../token';
import { QueueController } from './queue.controller';
import { QueueService } from './queue.service';
import { QueueTimeEstimatorService } from './queue-time-estimator.service';
import { VERIFICATION_QUEUE } from './queue.types';

/**
 * @module queue/queue.module
 *
 * Configures BullMQ with a Valkey connection, registers the verification
 * queue, and provides queue status/enqueue services + REST controller.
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
    // QueueService needs TokenService for display info
    TokenModule,
  ],
  controllers: [QueueController],
  providers: [QueueService, QueueTimeEstimatorService],
  exports: [BullModule, QueueService],
})
export class QueueModule {}
