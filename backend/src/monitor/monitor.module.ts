import { Module } from '@nestjs/common';

import { ValkeyModule } from '../infrastructure/valkey/valkey.module';
import { TokenModule } from '../token';
import { MonitorGateway } from './monitor.gateway';
import { MonitorService } from './monitor.service';
import { MonitorFilterService } from './monitor-filter.service';
import { PumpPortalService } from './pump-portal.service';
import { SolPriceService } from './sol-price.service';
import { TradeWatcherService } from './trade-watcher.service';

/**
 * Feature module for the Qualty Monitor — live pump.fun utility token feed.
 *
 * Connects to PumpPortal WebSocket to receive newly launched tokens,
 * fetches IPFS metadata via {@link TokenMetadataService}, filters for utility
 * tokens, tracks market cap via trade events, and broadcasts to frontend
 * clients via WebSocket.
 *
 * Depends on {@link ValkeyModule} for website deduplication keys and
 * {@link TokenModule} for IPFS metadata fetching.
 */
@Module({
  imports: [ValkeyModule, TokenModule],
  providers: [
    PumpPortalService,
    MonitorFilterService,
    SolPriceService,
    TradeWatcherService,
    MonitorService,
    MonitorGateway,
  ],
})
export class MonitorModule {}
