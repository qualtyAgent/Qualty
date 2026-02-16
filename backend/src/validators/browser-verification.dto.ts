import { Transform, Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsNotEmpty, IsOptional, IsString, ValidateNested } from 'class-validator';

// Shared error message for malformed claim items
const CLAIM_FORMAT_ERROR = 'Each claim must be a string or { claim, verify } object';

// ====================================================================
// normalizeClaims — transform function that runs before validation.
// The API accepts claims as either plain strings or { claim, verify }
// objects. This normalizer converts plain strings into the object
// format so the rest of the pipeline only deals with one shape.
// Also trims whitespace on all string fields.
// ====================================================================
const normalizeClaims = (value: unknown): unknown => {
  if (!Array.isArray(value)) return value;

  return value.map((item) => {
    // Plain string → convert to { claim, verify } with same text
    if (typeof item === 'string') {
      const trimmed = item.trim();
      return { claim: trimmed, verify: trimmed };
    }

    // Not an object → pass through (validation will reject it)
    if (typeof item !== 'object' || item === null) return item;

    // Object → trim string fields if present
    const candidate = item as { claim?: unknown; verify?: unknown };
    return {
      ...candidate,
      ...(typeof candidate.claim === 'string' ? { claim: candidate.claim.trim() } : {}),
      ...(typeof candidate.verify === 'string' ? { verify: candidate.verify.trim() } : {}),
    };
  });
};

// ====================================================================
// BrowserVerificationClaimDto — validates a single claim item within the
// claims array. Each claim must have a non-empty string `claim` field
// and an optional `verify` string (instructions for the browser agent).
// ====================================================================
export class BrowserVerificationClaimDto {
  @IsString({ message: CLAIM_FORMAT_ERROR })
  @IsNotEmpty({ message: CLAIM_FORMAT_ERROR })
  claim!: string;

  @IsOptional()
  @IsString({ message: CLAIM_FORMAT_ERROR })
  verify?: string;
}

// ====================================================================
// CreateBrowserVerificationBodyDto — validates the POST /api/v1/browser-verifications request body.
// Requires a non-empty URL string and at least one claim. The claims
// array is normalized (strings → objects) before validation runs.
// ====================================================================
export class CreateBrowserVerificationBodyDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'url and claims[] required' })
  @IsNotEmpty({ message: 'url and claims[] required' })
  url!: string;

  @Transform(({ value }) => normalizeClaims(value))
  @IsArray({ message: 'url and claims[] required' })
  @ArrayMinSize(1, { message: 'url and claims[] required' })
  @ValidateNested({ each: true })
  @Type(() => BrowserVerificationClaimDto)
  claims!: BrowserVerificationClaimDto[];
}
