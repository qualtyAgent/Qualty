import { BadRequestException, Controller, Get, Param, Post, Query } from '@nestjs/common';

import { AddressParamDto } from '../common/address-param.dto';
import { MonitorPersistenceService } from '../monitor-persistence';
import { MonitorStatsPayload } from '../types/monitor';
import { MonitoredTokenDto, MonitorTokensPaginatedDto, MonitorTokensQueryDto } from './monitor.dto';
import { MonitorService } from './monitor.service';
import { MonitorStateService } from './monitor-state.service';

@Controller('monitor')
export class MonitorController {
  constructor(
    private readonly monitorPersistenceService: MonitorPersistenceService,
    private readonly monitorStateService: MonitorStateService,
    private readonly monitorService: MonitorService,
  ) {}

  /**
   * `GET /api/v1/monitor/tokens?page=0&limit=20&status=monitoring`
   *
   * Returns paginated monitor tokens with metadata + latest mcap from Valkey.
   */
  @Get('tokens')
  async getTokens(@Query() query: MonitorTokensQueryDto): Promise<MonitorTokensPaginatedDto> {
    const { page, limit, status } = query;
    const filter = status ? { status } : undefined;

    const result = await this.monitorPersistenceService.findPaginated({ page, limit }, filter);
    const items = result.items.map(MonitoredTokenDto.fromEntity);
    await this.monitorStateService.enrichWithMcap(items);

    return new MonitorTokensPaginatedDto(items, result.total, page, limit);
  }

  /** `POST /api/v1/monitor/tokens/:address/retry` — retries a failed token. */
  @Post('tokens/:address/retry')
  async retryToken(@Param() { address }: AddressParamDto): Promise<void> {
    const accepted = await this.monitorService.retryFailedToken(address);
    if (!accepted) throw new BadRequestException('Token not found or not in failed status');
  }

  /** `GET /api/v1/monitor/stats` — returns all-time + today stats. */
  @Get('stats')
  async getStats(): Promise<MonitorStatsPayload> {
    const [allTime, today] = await Promise.all([
      this.monitorStateService.getStats(),
      this.monitorStateService.getTodayStats(),
    ]);
    return { allTime, today };
  }
}
