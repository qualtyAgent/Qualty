import { Controller, Get, NotFoundException, Param, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';

import { VerificationPipelineParamsDto } from '../verification-pipeline/verification-pipeline.dto';
import { PublicApiService } from './public-api.service';
import { PublicApiTokenResponse } from './public-api.types';

/**
 * Read-only public API for cached verification results.
 *
 * External consumers call this with a Solana token address to get
 * cached scan data. Never triggers scans — returns 404 if the token
 * hasn't been scanned yet.
 *
 * Rate limited to 30 requests per minute per IP to prevent abuse.
 */
@Controller('public/tokens')
@UseGuards(ThrottlerGuard)
@Throttle({ default: { limit: 30, ttl: 60000 } })
export class PublicApiController {
  constructor(private readonly publicApiService: PublicApiService) {}

  /**
   * `GET /api/v1/public/tokens/:address`
   *
   * Returns cached scan results for a token. Includes both full scan
   * verification data (claims + verdicts) and quick scan (sprinter) results.
   *
   * @returns 200 with {@link PublicApiTokenResponse} if the token exists
   * @throws 404 if the token has never been scanned
   */
  @Get(':address')
  async getToken(@Param() params: VerificationPipelineParamsDto): Promise<PublicApiTokenResponse> {
    const result = await this.publicApiService.getTokenData(params.address);
    if (!result) throw new NotFoundException('Token not found');

    return result;
  }
}
