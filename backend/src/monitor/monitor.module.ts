import { Module } from '@nestjs/common';

import { ValkeyModule } from '../infrastructure/valkey/valkey.module';
import { MonitorInfrastructureModule } from '../monitor-infrastructure';
import { TokenModule } from '../token';
import { MonitorService } from './monitor.service';
import { MonitorFilterService } from './monitor-filter.service';
import { MonitorHttpClientService } from './monitor-http-client.service';
import { PumpPortalService } from './pump-portal.service';

/**
 * Feature module for the Qualty Monitor — live pump.fun utility token feed.
 *
 * Runs as a standalone process. Connects to PumpPortal WebSocket, fetches IPFS
 * metadata, filters for utility tokens, persists to DB, tracks market cap via
 * trade events, and publishes to Valkey Pub/Sub for the API backend to forward
 * to WebSocket clients.
 *
 * Mutable state (trade watchlist, SOL price cache, snapshot timer) lives in
 * per-process runtime classes created by {@link MonitorService}.
 */
@Module({
  imports: [ValkeyModule, TokenModule, MonitorInfrastructureModule],
  providers: [PumpPortalService, MonitorFilterService, MonitorHttpClientService, MonitorService],
  exports: [PumpPortalService],
})
export class MonitorModule {}
