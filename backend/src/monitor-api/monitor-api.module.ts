import { Module } from '@nestjs/common';

import { ValkeyModule } from '../infrastructure/valkey/valkey.module';
import { MonitorInfrastructureModule } from '../monitor-infrastructure';
import { VerificationPipelineModule } from '../verification-pipeline';
import { MonitorController } from './monitor.controller';
import { MonitorGateway } from './monitor.gateway';
import { MonitorApiService } from './monitor-api.service';
import { MonitorPubSubService } from './monitor-pubsub.service';

/**
 * Lightweight monitor module for the API backend.
 *
 * Provides the REST endpoints, WebSocket gateway, stats, and retry logic
 * without any PumpPortal connection or runtime services.
 * The full {@link MonitorModule} is only imported by the monitor process.
 */
@Module({
  imports: [ValkeyModule, MonitorInfrastructureModule, VerificationPipelineModule],
  providers: [MonitorPubSubService, MonitorApiService, MonitorGateway],
  controllers: [MonitorController],
})
export class MonitorApiModule {}
