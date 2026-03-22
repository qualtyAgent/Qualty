import { Controller, Get, NotFoundException, Param, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';

import { AddressParamDto } from '../../common/address-param.dto';
import { PublicApiService } from '../public-api.service';
import { TokenScanResponseDto } from './v2.dto';

/**
 * V2 public API controller for cached scan results.
 * Rate limited to 30 requests per minute per IP.
 */
@ApiTags('Public API v2')
@Controller({ path: 'public/tokens', version: '2' })
@UseGuards(ThrottlerGuard)
@Throttle({ default: { limit: 30, ttl: 60000 } })
export class V2PublicApiController {
  constructor(private readonly publicApiService: PublicApiService) {}

  /**
   * `GET /api/v2/public/tokens/:address`
   *
   * Returns cached scan results for a token using the v2 response shape.
   * Quick scan uses boolean `caMatch`/`socialsMatch` fields.
   */
  @Get(':address')
  @ApiOperation({ summary: 'Get cached scan results for a token (v2)' })
  @ApiParam({ name: 'address', description: 'Solana token contract address (mint)' })
  @ApiResponse({ status: 200, description: 'Token found', type: TokenScanResponseDto })
  @ApiResponse({ status: 404, description: 'Token has never been scanned' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded' })
  async getToken(@Param() params: AddressParamDto): Promise<TokenScanResponseDto> {
    const data = await this.publicApiService.getTokenData(params.address);
    if (!data) throw new NotFoundException('Token not found');

    return TokenScanResponseDto.fromDomain(data);
  }
}
