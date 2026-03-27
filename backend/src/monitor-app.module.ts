import { Module } from '@nestjs/common';

import { MetricsController } from './infrastructure/controllers/metrics.controller';
import { PersistenceModule } from './infrastructure/persistence/persistence.module';
import { ValkeyModule } from './infrastructure/valkey/valkey.module';
import { MonitorModule } from './monitor';
import { MonitorHealthController } from './monitor/monitor-health.controller';

@Module({
  imports: [PersistenceModule, ValkeyModule, MonitorModule],
  controllers: [MonitorHealthController, MetricsController],
})
export class MonitorAppModule {}
