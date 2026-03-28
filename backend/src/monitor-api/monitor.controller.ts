import { BadRequestException, Controller, Get, Param, Post, Query } from '@nestjs/common';

import { AddressParamDto } from '../common/address-param.dto';
import type { MonitoredTokensFilter } from '../monitor-infrastructure';
import { McapCacheService, MonitorPersistenceService, MonitorStatsService } from '../monitor-infrastructure';
import { MonitorStatsPayload } from '../types/monitor';
import { MonitoredTokenDto, MonitorTokensPaginatedDto, MonitorTokensQueryDto } from './monitor.dto';
import { MonitorApiService } from './monitor-api.service';

@Controller('monitor')
export class MonitorController {
  constructor(
    private readonly monitorPersistenceService: MonitorPersistenceService,
    private readonly monitorStatsService: MonitorStatsService,
    private readonly mcapCacheService: McapCacheService,
    private readonly monitorApiService: MonitorApiService,
  ) {}

  /**
   * `GET /api/v1/monitor/tokens?page=0&limit=20&status=monitoring`
   *
   * Returns paginated monitor tokens with metadata + latest mcap from Valkey.
   */
  @Get('tokens')
  async getTokens(@Query() query: MonitorTokensQueryDto): Promise<MonitorTokensPaginatedDto> {
    const { page, limit, status, search, sortBy, sortOrder } = query;
    const filter: MonitoredTokensFilter | undefined =
      status || search || sortBy || sortOrder ? { status, search, sortBy, sortOrder } : undefined;

    const result = await this.monitorPersistenceService.findPaginated({ page, limit }, filter);
    const items = await this.mcapCacheService.withMcap(result.items.map(MonitoredTokenDto.fromEntity));

    return new MonitorTokensPaginatedDto(items, result.total, page, limit);
  }

  /** `POST /api/v1/monitor/tokens/:address/retry` — retries a failed token. */
  @Post('tokens/:address/retry')
  async retryToken(@Param() { address }: AddressParamDto): Promise<void> {
    const accepted = await this.monitorApiService.retryFailedToken(address);
    if (!accepted) throw new BadRequestException('Token not found or not in a retryable status');
  }

  /** `GET /api/v1/monitor/stats` — returns all-time + today stats. */
  @Get('stats')
  async getStats(): Promise<MonitorStatsPayload> {
    const [allTime, today] = await Promise.all([
      this.monitorStatsService.getStats(),
      this.monitorStatsService.getTodayStats(),
    ]);
    return { allTime, today };
  }
}
