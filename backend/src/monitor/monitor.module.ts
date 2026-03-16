import { Module } from '@nestjs/common';

import { ValkeyModule } from '../infrastructure/valkey/valkey.module';
import { IpfsMetadataService } from './ipfs-metadata.service';
import { MonitorGateway } from './monitor.gateway';
import { MonitorService } from './monitor.service';
import { MonitorFilterService } from './monitor-filter.service';
import { PumpPortalService } from './pump-portal.service';

/**
 * Feature module for the Qualty Monitor — live pump.fun utility token feed.
 *
 * Connects to PumpPortal WebSocket to receive newly launched tokens,
 * fetches IPFS metadata, filters for utility tokens (Twitter + custom website),
 * and broadcasts matches to frontend clients via WebSocket.
 *
 * Depends on {@link ValkeyModule} for website deduplication keys.
 */
@Module({
  imports: [ValkeyModule],
  providers: [PumpPortalService, IpfsMetadataService, MonitorFilterService, MonitorService, MonitorGateway],
})
export class MonitorModule {}
