import { Controller, Get, Inject, Param, Res } from '@nestjs/common';
import { Response } from 'express';

import { TokenCheckService } from '../services/token-check.service';
import { withSse } from '../utils/sse';
import { CheckAddressParamsDto } from '../validators/token-check.dto';

// Result type for the SSE stream — either the full check result or an error
type TokenCheckSseResult = Awaited<ReturnType<TokenCheckService['checkAddress']>> | { error: string };

@Controller('tokens')
export class TokenCheckController {
  constructor(@Inject(TokenCheckService) private readonly tokenCheckService: TokenCheckService) {}

  // GET /api/v1/tokens/:address/check — validate, call service, stream result via SSE.
  // Error handling is done automatically by withSse().
  @Get(':address/check')
  async check(@Param() params: CheckAddressParamsDto, @Res() res: Response): Promise<void> {
    await withSse<TokenCheckSseResult>(res, async ({ sendLog, sendResult }) => {
      const result = await this.tokenCheckService.checkAddress(params.address, sendLog);
      sendResult(result);
    });
  }
}
