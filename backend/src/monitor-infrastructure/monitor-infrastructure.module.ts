import { Module } from '@nestjs/common';

import { ValkeyModule } from '../infrastructure/valkey/valkey.module';
import { McapCacheService } from './mcap-cache.service';
import { MonitorDailyStatsRepository } from './monitor-daily-stats.repository';
import { MonitorPersistenceService } from './monitor-persistence.service';
import { MonitorStatsService } from './monitor-stats.service';
import { MonitoredTokenRepository } from './monitored-token.repository';

/**
 * Shared module providing persistence, stats counters, and mcap cache for
 * the monitor subsystem.
 *
 * Both `MonitorModule` and `VerificationModule` need access to monitored-token
 * persistence. Providing it here avoids a circular dependency:
 * `MonitorModule -> VerificationPipelineModule -> VerificationModule -> MonitorModule`.
 *
 * Consumers inject {@link MonitorPersistenceService}, {@link MonitorStatsService},
 * or {@link McapCacheService} — the repositories are internal implementation details.
 */
@Module({
  imports: [ValkeyModule],
  providers: [
    MonitoredTokenRepository,
    MonitorDailyStatsRepository,
    MonitorPersistenceService,
    MonitorStatsService,
    McapCacheService,
  ],
  exports: [MonitorPersistenceService, MonitorStatsService, McapCacheService],
})
export class MonitorInfrastructureModule {}
