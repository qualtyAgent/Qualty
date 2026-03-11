import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { CONFIG } from '../config';
import { TokenModule } from '../token';
import { QueueController } from './queue.controller';
import { QueueService } from './queue.service';
import { VERIFICATION_QUEUE } from './queue.types';
import { QueueTimeEstimatorService } from './queue-time-estimator.service';

/**
 * @module queue/queue.module
 *
 * Configures BullMQ with a Valkey connection, registers the verification
 * queue, and provides queue status/enqueue services + REST controller.
 */
@Module({
  imports: [
    // Connect BullMQ to Valkey using the same config as ValkeyService.
    // BullMQ creates its own ioredis clients internally — without
    // retryStrategy: () => null they'd use ioredis defaults (infinite
    // retries) and spam ECONNREFUSED errors if Valkey is down.
    BullModule.forRoot({
      connection: {
        host: CONFIG.valkey.host,
        port: CONFIG.valkey.port,
        password: CONFIG.valkey.password,
        // Same fail-fast policy as ValkeyService: no reconnection retries.
        // Without this, ioredis retry timers keep the event loop alive and
        // the process hangs on SIGTERM (zombie processes in watch mode).
        retryStrategy: () => null,
      },
    }),
    // Register the verification queue so it can be injected with @InjectQueue.
    // forceDisconnectOnShutdown makes @nestjs/bullmq call disconnect() (instant
    // socket close) instead of quit() (QUIT command + wait for response) during
    // shutdown. Without this, the Worker's blocking BZPOPMIN command can stall
    // quit() and prevent the process from exiting.
    BullModule.registerQueue({
      name: VERIFICATION_QUEUE,
      forceDisconnectOnShutdown: true,
    }),
    // QueueService needs TokenService for display info
    TokenModule,
  ],
  controllers: [QueueController],
  providers: [QueueService, QueueTimeEstimatorService],
  exports: [BullModule, QueueService],
})
export class QueueModule {}
