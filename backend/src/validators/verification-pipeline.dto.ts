import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString } from 'class-validator';

// ====================================================================
// VerificationPipelineParamsDto — validates the :address route param
// for the unified verification pipeline endpoint. Same pattern as the
// claims DTO: trims whitespace and requires a non-empty string.
// ====================================================================
export class VerificationPipelineParamsDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'address required' })
  address!: string;
}
