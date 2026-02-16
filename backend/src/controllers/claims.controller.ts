import { Controller, Get, Param, Res } from '@nestjs/common';
import { Response } from 'express';

import { ClaimsService } from '../services/claims.service';
import { withSse } from '../utils/sse';
import { ExtractClaimsParamsDto } from '../validators/claims.dto';

// Result type for the SSE stream — either the full check result or an error
type ClaimsSseResult = Awaited<ReturnType<ClaimsService['extractClaims']>> | { error: string };

@Controller('claims')
export class ClaimsController {
  constructor(private readonly claimsService: ClaimsService) {}

  // GET /api/v1/claims/:address/extract — validate, call service, stream result via SSE.
  // Error handling is done automatically by withSse().
  @Get(':address/extract')
  async extractClaims(@Param() params: ExtractClaimsParamsDto, @Res() res: Response): Promise<void> {
    await withSse<ClaimsSseResult>(res, async ({ sendLog, sendResult }) => {
      const result = await this.claimsService.extractClaims(params.address, sendLog);
      sendResult(result);
    });
  }
}
