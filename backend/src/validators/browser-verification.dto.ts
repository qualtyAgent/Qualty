import { Transform, Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsNotEmpty, IsOptional, IsString, ValidateNested } from 'class-validator';

// Shared error message for malformed claim items
const CLAIM_FORMAT_ERROR = 'Each claim must be an object with a string claim field';

// ====================================================================
// BrowserVerificationClaimDto — validates a single claim item within the
// claims array. Each claim must have a non-empty string `claim` field.
// The `pass_condition` field is optional — if omitted, the claim text itself is used.
// ====================================================================
export class BrowserVerificationClaimDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: CLAIM_FORMAT_ERROR })
  @IsNotEmpty({ message: CLAIM_FORMAT_ERROR })
  claim!: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString({ message: CLAIM_FORMAT_ERROR })
  @IsNotEmpty({ message: CLAIM_FORMAT_ERROR })
  pass_condition?: string;
}

// ====================================================================
// CreateBrowserVerificationBodyDto — validates the POST /api/v1/browser-verifications request body.
// Requires a non-empty URL string and at least one claim object.
// ====================================================================
export class CreateBrowserVerificationBodyDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'url and claims[] required' })
  @IsNotEmpty({ message: 'url and claims[] required' })
  url!: string;

  @IsArray({ message: 'url and claims[] required' })
  @ArrayMinSize(1, { message: 'url and claims[] required' })
  @ValidateNested({ each: true })
  @Type(() => BrowserVerificationClaimDto)
  claims!: BrowserVerificationClaimDto[];
}
