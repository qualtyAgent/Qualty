import { Controller, Get, Logger, NotFoundException, Param, Post, Query, Res, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { Response } from 'express';

import { AddressParamDto } from '../common/address-param.dto';
import { InternalGuard } from '../infrastructure/guards/internal.guard';
import { VerificationPipelineResult, VerificationStatusResponse } from '../types/verification-pipeline';
import { withSse } from '../utils/sse';
import { ReportImageService } from './report-image.service';
import { VerificationPipelineService } from './verification-pipeline.service';

// SSE result type — either the pipeline result or an error
type VerificationSseResult = VerificationPipelineResult | { error: string };

/** Structured response for the internal pipeline endpoint. */
interface InternalPipelineResponse {
  success: boolean;
  result?: VerificationPipelineResult;
  error?: string;
}

/** Cache the generated report PNG for 5 minutes in the browser. */
const REPORT_IMAGE_CACHE_SECONDS = 300;

/**
 * REST + SSE endpoints for the verification pipeline.
 *
 * - `POST :address/internal` — internal JSON endpoint (guarded by shared secret)
 * - `POST :address` — SSE endpoint, runs stages 1+2 and enqueues stage 3
 * - `GET :address/status` — polling endpoint for the verify page lifecycle
 * - `GET :address/report-image` — on-demand PNG report card for sharing
 */
@Controller('verifications')
export class VerificationController {
  private readonly logger = new Logger(VerificationController.name);

  constructor(
    private readonly pipelineService: VerificationPipelineService,
    private readonly reportImageService: ReportImageService,
  ) {}

  /**
   * `POST /api/v1/verifications/:address/internal?force=true&notifyDiscord=true&triggerSprinter=true`
   *
   * Internal endpoint for the monitor process. Runs the pipeline and returns
   * a structured JSON response. Protected by `InternalGuard` (shared secret).
   *
   * Always returns HTTP 200 with `{ success, result/error }` so the caller
   * can distinguish pipeline failures from transport failures.
   */
  @Post(':address/internal')
  @UseGuards(InternalGuard)
  async runInternal(
    @Param() params: AddressParamDto,
    @Query('force') force: string | undefined,
    @Query('notifyDiscord') notifyDiscord: string | undefined,
    @Query('triggerSprinter') triggerSprinter: string | undefined,
  ): Promise<InternalPipelineResponse> {
    try {
      const result = await this.pipelineService.run(
        params.address,
        force === 'true',
        notifyDiscord === 'true',
        triggerSprinter === 'true',
      );
      return { success: true, result };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Internal pipeline run failed for ${params.address}: ${message}`);
      return { success: false, error: message };
    }
  }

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
    @Param() params: AddressParamDto,
    @Query('force') force: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    // Query params come as strings — treat "true" as force rescan
    const forceRescan = force === 'true';

    await withSse<VerificationSseResult>(res, async ({ sendResult }) => {
      const result = await this.pipelineService.run(params.address, forceRescan);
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
  async getStatus(@Param() params: AddressParamDto): Promise<VerificationStatusResponse> {
    return this.pipelineService.getStatus(params.address);
  }

  /**
   * `GET /api/v1/verifications/:address/report-image`
   *
   * Generates a PNG verification report card for the given token.
   * Returns 404 if the token or a completed verification doesn't exist.
   * Rate-limited to 10 requests per minute per IP.
   */
  @Get(':address/report-image')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async getReportImage(@Param() params: AddressParamDto, @Res() res: Response): Promise<void> {
    const result = await this.reportImageService.generateReport(params.address);

    if (!result) throw new NotFoundException('No completed verification found for this token');

    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Length', result.buffer.byteLength);
    res.setHeader('Content-Disposition', `inline; filename="${result.filename}"`);
    res.setHeader('Cache-Control', `public, max-age=${REPORT_IMAGE_CACHE_SECONDS}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(result.buffer);
  }
}
