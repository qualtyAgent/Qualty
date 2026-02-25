import { Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import { Response } from 'express';

import { VerificationPipelineService } from '../services/verification-pipeline.service';
import { VerificationPipelineResult, VerificationStatusResponse } from '../types/verification-pipeline';
import { withSse } from '../utils/sse';
import { VerificationPipelineParamsDto } from '../validators/verification-pipeline.dto';

// SSE result type — either the pipeline result or an error
type VerificationSseResult = VerificationPipelineResult | { error: string };

/**
 * REST + SSE endpoints for the verification pipeline.
 *
 * - `POST :address` — SSE endpoint, runs stages 1+2 and enqueues stage 3
 * - `GET :address/status` — polling endpoint for the verify page lifecycle
 */
@Controller('verifications')
export class VerificationController {
  constructor(private readonly pipelineService: VerificationPipelineService) {}

  /**
   * `POST /api/v1/verifications/:address?force=true`
   *
   * Runs stages 1+2 of the verification pipeline (token metadata + claim
   * extraction), then enqueues stage 3 (browser verification) as a BullMQ job.
   * Streams progress logs via SSE and sends the final result at the end.
   *
   * The `force` query param skips the "already verified" cache check and
   * re-enqueues stage 3. Stages 1+2 always serve from cache when available.
   */
  @Post(':address')
  async runPipeline(
    @Param() params: VerificationPipelineParamsDto,
    @Query('force') force: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    // Query params come as strings — treat "true" as force rescan
    const forceRescan = force === 'true';

    await withSse<VerificationSseResult>(res, async ({ sendLog, sendResult }) => {
      const result = await this.pipelineService.run(params.address, forceRescan, sendLog);
      sendResult(result);
    });
  }

  /**
   * `GET /api/v1/verifications/:address/status`
   *
   * Returns the current verification lifecycle state for a token.
   * The frontend polls this to decide what to render on `/verify/:address`.
   */
  @Get(':address/status')
  async getStatus(@Param() params: VerificationPipelineParamsDto): Promise<VerificationStatusResponse> {
    return this.pipelineService.getStatus(params.address);
  }
}
