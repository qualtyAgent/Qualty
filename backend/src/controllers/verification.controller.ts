import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import { Response } from 'express';

import { VerificationPipelineService } from '../services/verification-pipeline.service';
import { VerificationPipelineResult } from '../types/verification-pipeline';
import { withSse } from '../utils/sse';
import { VerificationPipelineParamsDto } from '../validators/verification-pipeline.dto';

// SSE result type — either the pipeline result or an error
type VerificationSseResult = VerificationPipelineResult | { error: string };

@Controller('verifications')
export class VerificationController {
  constructor(private readonly pipelineService: VerificationPipelineService) {}

  /**
   * GET /api/v1/verifications/:address?force=true
   *
   * Returns the verification for a token address. Checks the DB cache
   * at each pipeline stage and only runs what's missing. Streams progress
   * logs via SSE and sends the final result at the end.
   *
   * The `force` query param bypasses all cache and reruns from scratch.
   */
  @Get(':address')
  async getVerification(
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
}
