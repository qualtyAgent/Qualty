import { Module } from '@nestjs/common';

import { ValkeyModule } from '../infrastructure/valkey/valkey.module';
import { MonitorPersistenceModule } from '../monitor-persistence';
import { TokenModule } from '../token';
import { VerificationPipelineModule } from '../verification-pipeline';
import { LeaderElectionService } from './leader-election.service';
import { McapCacheService } from './mcap-cache.service';
import { MonitorController } from './monitor.controller';
import { MonitorGateway } from './monitor.gateway';
import { MonitorService } from './monitor.service';
import { MonitorFilterService } from './monitor-filter.service';
import { MonitorPubSubService } from './monitor-pubsub.service';
import { MonitorStatsService } from './monitor-stats.service';
import { PumpPortalService } from './pump-portal.service';

/**
 * Feature module for the Qualty Monitor — live pump.fun utility token feed.
 *
 * Connects to PumpPortal WebSocket to receive newly launched tokens,
 * fetches IPFS metadata via {@link TokenMetadataService}, filters for utility
 * tokens, persists to DB, tracks market cap via trade events, and broadcasts
 * to frontend via WebSocket + REST.
 *
 * Uses leader election (Valkey) so only one replica processes the feed.
 * All replicas serve WebSocket clients via Pub/Sub forwarding.
 *
 * Leader-owned mutable state (trade watchlist, SOL price cache, snapshot timer)
 * lives in per-election runtime classes created by {@link MonitorService},
 * not in singleton NestJS providers.
 */
@Module({
  imports: [ValkeyModule, TokenModule, VerificationPipelineModule, MonitorPersistenceModule],
  providers: [
    LeaderElectionService,
    MonitorStatsService,
    McapCacheService,
    MonitorPubSubService,
    PumpPortalService,
    MonitorFilterService,
    MonitorService,
    MonitorGateway,
  ],
  controllers: [MonitorController],
  exports: [MonitorPersistenceModule],
})
export class MonitorModule {}
