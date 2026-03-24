import { Module } from '@nestjs/common';

import { MonitorDailyStatsRepository } from './monitor-daily-stats.repository';
import { MonitorPersistenceService } from './monitor-persistence.service';
import { MonitoredTokenRepository } from './monitored-token.repository';

/**
 * Shared module providing persistence for monitored tokens and daily stats.
 *
 * Both `MonitorModule` and `VerificationModule` need access to monitored-token
 * persistence. Providing it here avoids a circular dependency:
 * `MonitorModule → VerificationPipelineModule → VerificationModule → MonitorModule`.
 *
 * Consumers inject {@link MonitorPersistenceService} — the repositories are
 * internal implementation details.
 */
@Module({
  providers: [MonitoredTokenRepository, MonitorDailyStatsRepository, MonitorPersistenceService],
  exports: [MonitorPersistenceService],
})
export class MonitorPersistenceModule {}
