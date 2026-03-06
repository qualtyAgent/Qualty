/**
 * @module sprinter/sprinter.controller
 *
 * HTTP controller for the Sprinter endpoint. Accepts a Solana token address,
 * runs the sprinter flow (token fetch → website crawl → CA + social checks),
 * and streams progress + results via SSE.
 */

import { Controller, Param, Post, Res } from '@nestjs/common';
import { Response } from 'express';

import { SprintResult } from '../types/sprinter';
import { withSse } from '../utils/sse';
import { VerificationPipelineParamsDto } from '../verification-pipeline/verification-pipeline.dto';
import { SprinterService } from './sprinter.service';

@Controller('sprint')
export class SprinterController {
  constructor(private readonly sprinterService: SprinterService) {}

  /**
   * `POST /api/v1/sprint/:address`
   *
   * Runs a quick Sprinter scan on the token's website. Streams progress
   * logs as SSE events and sends the final SprintResult when done.
   */
  @Post(':address')
  async sprint(@Param() params: VerificationPipelineParamsDto, @Res() res: Response): Promise<void> {
    await withSse<SprintResult>(res, async ({ sendResult }) => {
      const result = await this.sprinterService.run(params.address);
      sendResult(result);
    });
  }
}
