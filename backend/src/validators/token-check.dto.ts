import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString } from 'class-validator';

// ====================================================================
// CheckAddressParamsDto — validates the :address route parameter for
// the token check endpoint. Trims whitespace and ensures it's a
// non-empty string before the controller ever sees it.
// ====================================================================
export class CheckAddressParamsDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'address required' })
  address!: string;
}
