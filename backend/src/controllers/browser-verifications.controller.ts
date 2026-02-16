import { Body, Controller, Post, Res } from '@nestjs/common';
import { Response } from 'express';

import { BrowserAgentService } from '../services/browser-agent/browser-agent.service';
import { VerificationResult, VerifyClaim } from '../types/verification';
import { withSse } from '../utils/sse';
import { CreateBrowserVerificationBodyDto } from '../validators/browser-verification.dto';

// Result type for the SSE stream — either a verification result or an error
type BrowserVerificationSseResult = { verification: VerificationResult } | { error: string };

@Controller('browser-verifications')
export class BrowserVerificationsController {
  constructor(private readonly browserAgentService: BrowserAgentService) {}

  // POST /api/v1/browser-verifications — validate, call browser agent service, stream result via SSE.
  // Error handling is done automatically by withSse().
  @Post()
  async createBrowserVerification(@Body() body: CreateBrowserVerificationBodyDto, @Res() res: Response): Promise<void> {
    const { url } = body;

    // Map DTO claims to the service's VerifyClaim format (default verify = claim text)
    const claims: VerifyClaim[] = body.claims.map((claim) => ({
      claim: claim.claim,
      verify: claim.verify || claim.claim,
    }));

    await withSse<BrowserVerificationSseResult>(res, async ({ sendLog, sendResult }) => {
      sendLog(`Testing ${claims.length} claim(s) against ${url}`);
      const verification = await this.browserAgentService.verify(url, claims);

      sendLog(
        `\
Done: ${verification.verified.length} claims in ${verification.stepsUsed} steps \
(${(verification.totalTimeMs / 1000).toFixed(1)}s, $${(verification.apiCost || 0).toFixed(4)})`,
      );

      sendResult({ verification });
    });
  }
}
