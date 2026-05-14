import { ApiProperty, ApiSchema } from '@nestjs/swagger';

import { SprintCheckStatus } from '../../types/sprinter';
import { ClaimStatus } from '../../types/verification';
import { FullScanData, QuickScanData, TokenScanData } from '../public-api.types';

/** A single claim verdict in the public API response. */
@ApiSchema({ name: 'V1ClaimVerdict' })
export class ClaimVerdictDto {
  @ApiProperty({ description: 'Short label describing the claimed feature' })
  claim!: string;

  @ApiProperty({ description: 'Verdict status, or "pending" if verification has not run yet' })
  status!: ClaimStatus | 'pending';

  @ApiProperty({
    description: 'Evidence summary supporting the verdict — null when pending',
    nullable: true,
    type: String,
  })
  evidence!: string | null;

  constructor(claim: string, status: ClaimStatus | 'pending', evidence: string | null) {
    this.claim = claim;
    this.status = status;
    this.evidence = evidence;
  }

  static fromPending(claim: string): ClaimVerdictDto {
    return new ClaimVerdictDto(claim, 'pending', null);
  }

  static fromVerdict(claim: string, status: ClaimStatus, evidence: string): ClaimVerdictDto {
    return new ClaimVerdictDto(claim, status, evidence);
  }
}

/**
 * Full scan verification section.
 * - `completed` — all claims verified by the browser agent
 * - `pending` — claims extracted but not all verified yet
 * - `extracting` — Stage 2 (claim extraction) is currently running
 * - `no_claims` — token was scanned but no verifiable claims were found
 * - `no_twitter` — token has no linked X/Twitter account
 * - `not_verified` — no scan has been run for this token
 * - `service_error` - Qualty is currently experiencing issues; retry shortly
 */
@ApiSchema({ name: 'V1FullScanResult' })
export class FullScanResultDto {
  @ApiProperty({
    description: 'Current state of the full scan',
    enum: ['completed', 'pending', 'extracting', 'no_claims', 'no_twitter', 'not_verified', 'service_error'],
  })
  status!: 'completed' | 'pending' | 'extracting' | 'no_claims' | 'no_twitter' | 'not_verified' | 'service_error';

  @ApiProperty({
    description: 'Claim verdicts - empty when not_verified, extracting, no_claims, no_twitter, or service_error',
    type: [ClaimVerdictDto],
  })
  claims!: ClaimVerdictDto[];

  constructor(
    status: 'completed' | 'pending' | 'extracting' | 'no_claims' | 'no_twitter' | 'not_verified' | 'service_error',
    claims: ClaimVerdictDto[],
  ) {
    this.status = status;
    this.claims = claims;
  }

  static fromDomain(data: FullScanData): FullScanResultDto {
    if (
      data.status === 'not_verified' ||
      data.status === 'extracting' ||
      data.status === 'no_claims' ||
      data.status === 'no_twitter' ||
      data.status === 'service_error'
    ) {
      return new FullScanResultDto(data.status, []);
    }

    if (data.status === 'pending') {
      return new FullScanResultDto(
        'pending',
        data.claims.map((c) => ClaimVerdictDto.fromPending(c.claim)),
      );
    }

    return new FullScanResultDto(
      'completed',
      data.verdicts.map((v) => ClaimVerdictDto.fromVerdict(v.claim, v.status, v.evidence)),
    );
  }
}

/**
 * Quick scan section (v1).
 * Uses string-based `SprintCheckStatus` values for CA and socials checks.
 */
@ApiSchema({ name: 'V1QuickScanResult' })
export class QuickScanResultDto {
  @ApiProperty({ description: 'Current state of the quick scan', enum: ['completed', 'not_scanned'] })
  status!: 'completed' | 'not_scanned';

  @ApiProperty({
    description: 'CA check result — null when not scanned',
    nullable: true,
    enum: ['match', 'mismatch', 'not_found'],
  })
  caStatus!: SprintCheckStatus | null;

  @ApiProperty({
    description: 'Twitter/X social link check — null when not scanned',
    nullable: true,
    enum: ['match', 'mismatch', 'not_found'],
  })
  socialsStatus!: SprintCheckStatus | null;

  @ApiProperty({
    description: 'Whether the site was unreachable — null when not scanned',
    nullable: true,
    type: Boolean,
  })
  siteUnreachable!: boolean | null;

  constructor(
    status: 'completed' | 'not_scanned',
    caStatus: SprintCheckStatus | null,
    socialsStatus: SprintCheckStatus | null,
    siteUnreachable: boolean | null,
  ) {
    this.status = status;
    this.caStatus = caStatus;
    this.socialsStatus = socialsStatus;
    this.siteUnreachable = siteUnreachable;
  }

  static fromDomain(data: QuickScanData): QuickScanResultDto {
    if (data.status === 'not_scanned') return new QuickScanResultDto('not_scanned', null, null, null);

    const caCheck = data.checks.find((c) => c.type === 'ca');
    const socialsCheck = data.checks.find((c) => c.type === 'social_twitter');

    return new QuickScanResultDto(
      'completed',
      caCheck?.status ?? null,
      socialsCheck?.status ?? null,
      data.siteUnreachable,
    );
  }
}

/** Top-level v1 response for `GET /api/v1/public/tokens/:address`. */
@ApiSchema({ name: 'V1TokenScanResponse' })
export class TokenScanResponseDto {
  @ApiProperty({ description: 'Solana token mint address' })
  address!: string;

  @ApiProperty({ description: 'Token display name' })
  name!: string;

  @ApiProperty({ description: 'Token ticker symbol' })
  symbol!: string;

  @ApiProperty({ description: 'Token image URL — null if unavailable', nullable: true, type: String })
  image!: string | null;

  @ApiProperty({ description: 'Full scan verification results', type: FullScanResultDto })
  fullScanResult!: FullScanResultDto;

  @ApiProperty({ description: 'Quick scan (sprinter) results', type: QuickScanResultDto })
  quickScanResult!: QuickScanResultDto;

  constructor(
    address: string,
    name: string,
    symbol: string,
    image: string | null,
    fullScanResult: FullScanResultDto,
    quickScanResult: QuickScanResultDto,
  ) {
    this.address = address;
    this.name = name;
    this.symbol = symbol;
    this.image = image;
    this.fullScanResult = fullScanResult;
    this.quickScanResult = quickScanResult;
  }

  static fromDomain(data: TokenScanData): TokenScanResponseDto {
    return new TokenScanResponseDto(
      data.token.address,
      data.token.name,
      data.token.symbol,
      data.token.image ?? null,
      FullScanResultDto.fromDomain(data.fullScan),
      QuickScanResultDto.fromDomain(data.quickScan),
    );
  }
}
