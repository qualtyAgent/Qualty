import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString } from 'class-validator';

/** Validates the `:address` route param — trims whitespace, requires a non-empty string. */
export class AddressParamDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'address required' })
  address!: string;
}
