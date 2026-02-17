import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString } from 'class-validator';

// ====================================================================
// ExtractClaimsParamsDto — validates the :address route parameter for
// the claims extraction endpoint. Trims whitespace and ensures it's a
// non-empty string before the controller ever sees it.
// ====================================================================
export class ExtractClaimsParamsDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'address required' })
  address!: string;
}
