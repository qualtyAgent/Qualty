import { Module } from '@nestjs/common';

import { ValkeyModule } from '../infrastructure/valkey/valkey.module';
import { IpfsMetadataService } from './ipfs-metadata.service';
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
 * fetches IPFS metadata, filters for utility tokens, tracks market cap
 * via trade events, and broadcasts to frontend clients via WebSocket.
 */
@Module({
  imports: [ValkeyModule],
  providers: [
    PumpPortalService,
    IpfsMetadataService,
    MonitorFilterService,
    SolPriceService,
    TradeWatcherService,
    MonitorService,
    MonitorGateway,
  ],
})
export class MonitorModule {}
