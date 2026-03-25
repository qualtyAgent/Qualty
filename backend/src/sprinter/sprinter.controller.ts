/**
 * @module sprinter/sprinter.controller
 *
 * HTTP controller for the Sprinter endpoint. Accepts a Solana token address,
 * runs the sprinter flow (token fetch → website crawl → CA + social checks),
 * and streams progress + results via SSE.
 *
 * Supports `?force=true` to bypass the cache and re-crawl from scratch.
 */

import { Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import { Response } from 'express';

import { AddressParamDto } from '../common/address-param.dto';
import { SprintResult, SprintStatusResponse } from '../types/sprinter';
import { withSse } from '../utils/sse';
import { SprinterService } from './sprinter.service';

@Controller('sprint')
export class SprinterController {
  constructor(private readonly sprinterService: SprinterService) {}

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
    return this.sprinterService.getStatus(params.address);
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
