import { Body, Controller, Post, Res } from '@nestjs/common';
import { Response } from 'express';

import { VerificationsService } from '../services/verifications.service';
import { VerificationResult, VerifyClaim } from '../types/verification';
import { withSse } from '../utils/sse';
import { CreateVerificationBodyDto } from '../validators/verification.dto';

// Result type for the SSE stream — either a verification result or an error
type VerificationSseResult = { verification: VerificationResult } | { error: string };

@Controller('verifications')
export class VerificationsController {
  constructor(private readonly verificationsService: VerificationsService) {}

  // POST /api/v1/verifications — validate, call verification service, stream result via SSE.
  // Error handling is done automatically by withSse().
  @Post()
  async createVerification(@Body() body: CreateVerificationBodyDto, @Res() res: Response): Promise<void> {
    const { url, tokenAddress } = body;
    const claims: VerifyClaim[] = body.claims.map((claim) => ({
      claim: claim.claim,
      passCondition: claim.passCondition ?? claim.claim,
    }));

    await withSse<VerificationSseResult>(res, async ({ sendLog, sendResult }) => {
      sendLog(`Verifying ${claims.length} claim(s) against ${url}`);
      // Pass tokenAddress (optional) so swap_tokens can default to the scanned token.
      // Pass sendLog as onLog so per-stage timing durations reach the SSE stream
      // (Phase 13: bridges dual-logging gap between vlog files and frontend log panel).
      const verification = await this.verificationsService.verify(url, claims, tokenAddress, sendLog);

      const summary =
        `Done: ${verification.verified.length} claims in ${verification.stepsUsed} steps ` +
        `(${(verification.totalTimeMs / 1000).toFixed(1)}s, $${(verification.apiCost || 0).toFixed(4)}), ` +
        `runId=${verification.runId}`;

      sendLog(summary);

      sendResult({ verification });
    });
  }
}
