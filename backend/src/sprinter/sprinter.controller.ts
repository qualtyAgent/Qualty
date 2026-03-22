/**
 * @module sprinter/sprinter.controller
 *
 * HTTP controller for the Sprinter endpoint. Accepts a Solana token address,
 * runs the sprinter flow (token fetch → website crawl → CA + social checks),
 * and streams progress + results via SSE.
 *
 * Supports `?force=true` to bypass the cache and re-crawl from scratch.
 */

import { Controller, Get, NotFoundException, Param, Post, Query, Res } from '@nestjs/common';
import { Response } from 'express';

import { AddressParamDto } from '../common/address-param.dto';
import { ValkeyService } from '../infrastructure/valkey/valkey.service';
import { SprintResult, SprintStatusResponse } from '../types/sprinter';
import { withSse } from '../utils/sse';
import { toSprintResult } from './sprint.converters';
import { SprintRepository } from './sprint.repository';
import { SprinterService } from './sprinter.service';

/** Valkey key prefix for tracking in-flight sprinter crawls. */
const SPRINT_RUNNING_PREFIX = 'sprint:running:';

// TODO: move getStatus() logic (Valkey check + DB lookup + toSprintResult)
// into SprinterService — controller should only delegate
@Controller('sprint')
export class SprinterController {
  constructor(
    private readonly sprinterService: SprinterService,
    private readonly sprintRepository: SprintRepository,
    private readonly valkey: ValkeyService,
  ) {}

  /**
   * `GET /api/v1/sprint/:address`
   *
   * Returns the sprint status for a token:
   * - `completed` + full SprintResult when a cached result exists
   * - `in_progress` when a crawl is currently running (Valkey lock)
   * - 404 when no result exists and nothing is running
   */
  @Get(':address')
  async getStatus(@Param() params: AddressParamDto): Promise<SprintStatusResponse> {
    // Check Valkey first — if a crawl is running (including forced rescans),
    // report in_progress so the frontend shows scanning state instead of stale results.
    const isRunning = await this.valkey.exists(`${SPRINT_RUNNING_PREFIX}${params.address}`);
    if (isRunning) return { status: 'in_progress' };

    // No active crawl — check DB for a cached result
    const cached = await this.sprintRepository.findLatestByAddress(params.address);
    if (cached) return { status: 'completed', result: toSprintResult(cached) };

    throw new NotFoundException('No sprint result found for this token');
  }

  /**
   * `POST /api/v1/sprint/:address?force=true`
   *
   * Runs a quick Sprinter scan on the token's website. Streams progress
   * logs as SSE events and sends the final SprintResult when done.
   * Returns cached results by default; pass `?force=true` to re-crawl.
   */
  @Post(':address')
  async sprint(
    @Param() params: AddressParamDto,
    @Query('force') force: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    await withSse<SprintResult>(res, async ({ sendResult }) => {
      const result = await this.sprinterService.run(params.address, force === 'true');
      sendResult(result);
    });
  }
}
