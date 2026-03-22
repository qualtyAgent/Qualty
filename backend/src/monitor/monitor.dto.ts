import { ApiProperty } from '@nestjs/swagger';

import { MonitoredTokenStatus } from '../types/monitor-status';
import { MonitoredTokenEntity } from './monitored-token.entity';

/** A single token in the paginated monitor response. */
export class MonitoredTokenDto {
  @ApiProperty({ description: 'Solana token mint address' })
  address!: string;

  @ApiProperty({ description: 'Token ticker symbol' })
  symbol!: string;

  @ApiProperty({ description: 'Token display name' })
  name!: string;

  @ApiProperty({ description: 'Token image URL — null if unavailable', nullable: true, type: String })
  image!: string | null;

  @ApiProperty({ description: 'X/Twitter profile URL — null if not linked', nullable: true, type: String })
  twitterUrl!: string | null;

  @ApiProperty({ description: 'X/Twitter handle without @ — null if not linked', nullable: true, type: String })
  twitterHandle!: string | null;

  @ApiProperty({ description: 'Token website URL — null if not set', nullable: true, type: String })
  websiteUrl!: string | null;

  @ApiProperty({ description: 'Current monitoring lifecycle status', enum: MonitoredTokenStatus })
  status!: MonitoredTokenStatus;

  @ApiProperty({ description: 'ISO timestamp of when the token was detected' })
  detectedAt!: string;

  @ApiProperty({ description: 'Market cap in SOL — present when trade data is available', required: false })
  marketCapSol?: number;

  @ApiProperty({ description: 'Market cap in USD — present when SOL price is available', required: false })
  marketCapUsd?: number;

  constructor(
    address: string,
    symbol: string,
    name: string,
    image: string | null,
    twitterUrl: string | null,
    twitterHandle: string | null,
    websiteUrl: string | null,
    status: MonitoredTokenStatus,
    detectedAt: string,
  ) {
    this.address = address;
    this.symbol = symbol;
    this.name = name;
    this.image = image;
    this.twitterUrl = twitterUrl;
    this.twitterHandle = twitterHandle;
    this.websiteUrl = websiteUrl;
    this.status = status;
    this.detectedAt = detectedAt;
  }

  static fromEntity(entity: MonitoredTokenEntity): MonitoredTokenDto {
    return new MonitoredTokenDto(
      entity.address,
      entity.token.symbol,
      entity.token.name,
      entity.token.image ?? null,
      entity.token.twitterUrl ?? null,
      entity.token.twitterHandle ?? null,
      entity.token.website ?? null,
      entity.status,
      entity.detectedAt.toISOString(),
    );
  }
}

/** Paginated list of monitor tokens. */
export class MonitorTokensPaginatedDto {
  @ApiProperty({ description: 'Monitor tokens for the requested page', type: [MonitoredTokenDto] })
  items!: MonitoredTokenDto[];

  @ApiProperty({ description: 'Total number of tokens matching the filter' })
  total!: number;

  @ApiProperty({ description: 'Current page (zero-indexed)' })
  page!: number;

  @ApiProperty({ description: 'Items per page' })
  limit!: number;

  constructor(items: MonitoredTokenDto[], total: number, page: number, limit: number) {
    this.items = items;
    this.total = total;
    this.page = page;
    this.limit = limit;
  }
}
