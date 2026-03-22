import { Controller, Get, Query } from '@nestjs/common';

import { MonitorStatsPayload } from '../types/monitor';
import { MonitoredTokenStatus } from '../types/monitor-status';
import { MonitoredTokenDto, MonitorTokensPaginatedDto } from './monitor.dto';
import { MonitorStateService } from './monitor-state.service';
import { MonitoredTokenRepository } from './monitored-token.repository';

// TODO: move business logic (mcap merge) to a MonitorService method — controller should only delegate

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
  ): Promise<MonitorTokensPaginatedDto> {
    const page = Math.max(0, Number(pageStr) || 0);
    const limit = Math.min(100, Math.max(1, Number(limitStr) || 20));

    const result = await this.statusRepo.findPaginated(page, limit, status);
    const items = result.items.map(MonitoredTokenDto.fromEntity);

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

    return new MonitorTokensPaginatedDto(items, result.total, page, limit);
  }

  /** `GET /api/v1/monitor/stats` — returns all-time + today stats. */
  @Get('stats')
  async getStats(): Promise<MonitorStatsPayload> {
    const [allTime, today] = await Promise.all([this.monitorState.getStats(), this.monitorState.getTodayStats()]);
    return { allTime, today };
  }
}
