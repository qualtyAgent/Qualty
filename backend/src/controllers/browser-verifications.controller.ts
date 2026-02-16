import { BadRequestException, Body, Controller, Inject, Post, Res } from '@nestjs/common';
import { Response } from 'express';

import { BrowserAgentService } from '../services/browser-agent/browser-agent.service';
import { VerificationResult, VerifyClaim } from '../types/verification';
import { withSse } from '../utils/sse';
import { CreateBrowserVerificationBodyDto } from '../validators/browser-verification.dto';

// Result type for the SSE stream — either a verification result or an error
type BrowserVerificationSseResult = { verification: VerificationResult } | { error: string };

// Shared validation message for malformed claims payloads.
const CLAIM_FORMAT_ERROR = 'Each claim must be a string or { claim, verify } object';

// Normalize mixed claim inputs into the strict VerifyClaim[] shape expected
// by the browser-agent service. This makes the endpoint resilient even when
// DTO transforms are unavailable in certain watch-mode runtimes.
const normalizeVerifyClaims = (input: unknown): VerifyClaim[] => {
  if (!Array.isArray(input) || input.length === 0) {
    throw new BadRequestException('url and claims[] required');
  }

  const normalized: VerifyClaim[] = [];

  for (const rawClaim of input) {
    // Plain string claim: use it for both claim label and verify instruction.
    if (typeof rawClaim === 'string') {
      const text = rawClaim.trim();
      if (!text) continue;
      normalized.push({ claim: text, verify: text });
      continue;
    }

    if (typeof rawClaim !== 'object' || rawClaim === null) {
      throw new BadRequestException(CLAIM_FORMAT_ERROR);
    }

    const candidate = rawClaim as { claim?: unknown; verify?: unknown };
    const claimText = typeof candidate.claim === 'string' ? candidate.claim.trim() : '';
    const verifyText = typeof candidate.verify === 'string' ? candidate.verify.trim() : '';

    // Allow payloads where only one field is provided by mirroring it.
    const resolvedClaim = claimText || verifyText;
    const resolvedVerify = verifyText || claimText;
    if (!resolvedClaim || !resolvedVerify) {
      throw new BadRequestException(CLAIM_FORMAT_ERROR);
    }

    normalized.push({
      claim: resolvedClaim,
      verify: resolvedVerify,
    });
  }

  if (normalized.length === 0) {
    throw new BadRequestException('url and claims[] required');
  }

  return normalized;
};

@Controller('browser-verifications')
export class BrowserVerificationsController {
  constructor(@Inject(BrowserAgentService) private readonly browserAgentService: BrowserAgentService) {}

  // POST /api/v1/browser-verifications — validate, call browser agent service, stream result via SSE.
  // Error handling is done automatically by withSse().
  @Post()
  async createBrowserVerification(@Body() body: CreateBrowserVerificationBodyDto, @Res() res: Response): Promise<void> {
    // Keep a defensive runtime layer here so this endpoint remains stable
    // even if class-transformer metadata is unavailable in watch mode.
    const url = typeof body?.url === 'string' ? body.url.trim() : '';
    if (!url) {
      throw new BadRequestException('url and claims[] required');
    }

    const claims = normalizeVerifyClaims((body as { claims?: unknown }).claims);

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
