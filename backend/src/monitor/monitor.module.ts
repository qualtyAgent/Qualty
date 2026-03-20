import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ValkeyModule } from '../infrastructure/valkey/valkey.module';
import { TokenModule } from '../token';
import { VerificationPipelineModule } from '../verification-pipeline';
import { MonitorController } from './monitor.controller';
import { MonitorGateway } from './monitor.gateway';
import { MonitorService } from './monitor.service';
import { MonitorFilterService } from './monitor-filter.service';
import { MonitorStateService } from './monitor-state.service';
import { MonitorTokenStatusRepository } from './monitor-token-status.repository';
import { MonitoredTokenEntity } from './monitored-token.entity';
import { PumpPortalService } from './pump-portal.service';
import { SolPriceService } from './sol-price.service';
import { TradeWatcherService } from './trade-watcher.service';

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
 */
@Module({
  imports: [
    ValkeyModule,
    TokenModule,
    forwardRef(() => VerificationPipelineModule),
    TypeOrmModule.forFeature([MonitoredTokenEntity]),
  ],
  providers: [
    MonitorStateService,
    MonitorTokenStatusRepository,
    PumpPortalService,
    MonitorFilterService,
    SolPriceService,
    TradeWatcherService,
    MonitorService,
    MonitorGateway,
  ],
  controllers: [MonitorController],
  exports: [MonitorTokenStatusRepository],
})
export class MonitorModule {}
