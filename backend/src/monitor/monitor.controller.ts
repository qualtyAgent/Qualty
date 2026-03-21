import { Controller, Get, Query } from '@nestjs/common';

import { MonitorStatsPayload } from '../types/monitor';
import { MonitoredTokenStatus } from '../types/monitor-status';
import { MonitorStateService } from './monitor-state.service';
import { MonitoredTokenEntity } from './monitored-token.entity';
import { MonitoredTokenRepository } from './monitored-token.repository';

// TODO: convert response interfaces to Swagger DTOs with @ApiProperty decorators
// TODO: move business logic (mcap merge, toResponse) to a MonitorService method — controller should only delegate

/** Response shape for the paginated monitor tokens endpoint. */
interface MonitorTokenResponse {
  address: string;
  symbol: string;
  name: string;
  image: string | null;
  twitterUrl: string | null;
  twitterHandle: string | null;
  websiteUrl: string | null;
  status: MonitoredTokenStatus;
  detectedAt: string;
  marketCapSol?: number;
  marketCapUsd?: number;
}

interface PaginatedResponse {
  items: MonitorTokenResponse[];
  total: number;
  page: number;
  limit: number;
}

/** Converts a status entity to the API response shape (without mcap — merged separately). */
const toResponse = (entity: MonitoredTokenEntity): MonitorTokenResponse => ({
  address: entity.address,
  symbol: entity.token.symbol,
  name: entity.token.name,
  image: entity.token.image ?? null,
  twitterUrl: entity.token.twitterUrl ?? null,
  twitterHandle: entity.token.twitterHandle ?? null,
  websiteUrl: entity.token.website ?? null,
  status: entity.status,
  detectedAt: entity.detectedAt.toISOString(),
});

@Controller('monitor')
export class MonitorController {
  constructor(
    private readonly statusRepo: MonitoredTokenRepository,
    private readonly monitorState: MonitorStateService,
  ) {}

  /**
   * `GET /api/v1/monitor/tokens?page=0&limit=20&status=monitoring`
   *
   * Returns paginated monitor tokens with metadata + latest mcap from Valkey.
   */
  @Get('tokens')
  async getTokens(
    @Query('page') pageStr?: string,
    @Query('limit') limitStr?: string,
    @Query('status') status?: MonitoredTokenStatus,
  ): Promise<PaginatedResponse> {
    const page = Math.max(0, Number(pageStr) || 0);
    const limit = Math.min(100, Math.max(1, Number(limitStr) || 20));

    const result = await this.statusRepo.findPaginated(page, limit, status);
    const items = result.items.map(toResponse);

    // Merge cached mcap data from Valkey
    const addresses = items.map((i) => i.address);
    const mcapMap = await this.monitorState.getMcapBulk(addresses);

    for (const item of items) {
      const mcap = mcapMap.get(item.address);
      if (mcap) {
        item.marketCapSol = mcap.marketCapSol;
        if (mcap.marketCapUsd != null) item.marketCapUsd = mcap.marketCapUsd;
      }
    }

    return { items, total: result.total, page, limit };
  }

  /** `GET /api/v1/monitor/stats` — returns all-time + today stats. */
  @Get('stats')
  async getStats(): Promise<MonitorStatsPayload> {
    const [allTime, today] = await Promise.all([this.monitorState.getStats(), this.monitorState.getTodayStats()]);
    return { allTime, today };
  }
}
