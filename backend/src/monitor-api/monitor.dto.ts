import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsEnum, IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

import type { MonitoredTokenWithToken } from '../monitor-infrastructure';
import { MonitoredTokenStatus } from '../types/monitor-status';

// Re-export so existing consumers that imported from here don't break
export type { PaginationParams } from '../types/common';
export type { MonitoredTokensFilter } from '../monitor-infrastructure';

/** Validated query params for `GET /monitor/tokens`. */
export class MonitorTokensQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @IsOptional()
  page: number = 0;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  @IsOptional()
  limit: number = 20;

  @Transform(({ value }) => {
    // Normalize to a single string — handles repeated query params (?status=a&status=b)
    const raw = Array.isArray(value) ? value.join(',') : value;
    if (!raw || typeof raw !== 'string') return undefined;
    const values = [
      ...new Set(
        raw
          .split(',')
          .map((s: string) => s.trim())
          .filter(Boolean),
      ),
    ];
    return values.length > 0 ? values : undefined;
  })
  @IsEnum(MonitoredTokenStatus, { each: true })
  @IsOptional()
  status?: MonitoredTokenStatus[];

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || undefined : undefined))
  @IsString()
  @IsOptional()
  search?: string;

  @IsIn(['detectedAt', 'updatedAt'])
  @IsOptional()
  sortBy?: 'detectedAt' | 'updatedAt';

  @IsIn(['asc', 'desc'])
  @IsOptional()
  sortOrder?: 'asc' | 'desc';
}

// ── Response DTOs ───────────────────────────────────────────────────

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

  static fromEntity(row: MonitoredTokenWithToken): MonitoredTokenDto {
    return new MonitoredTokenDto(
      row.address,
      row.token.symbol,
      row.token.name,
      row.token.image ?? null,
      row.token.twitterUrl ?? null,
      row.token.twitterHandle ?? null,
      row.token.website ?? null,
      row.status,
      row.detectedAt.toISOString(),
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
