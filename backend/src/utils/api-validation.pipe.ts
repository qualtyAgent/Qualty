import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { ValidationError } from 'class-validator';

export class ApiValidationPipe extends ValidationPipe {
  constructor() {
    super({
      transform: true,
      whitelist: true,
      exceptionFactory: (errors: ValidationError[]) => {
        const formattedErrors = ApiValidationPipe.formatErrors(errors);
        throw new BadRequestException(formattedErrors);
      },
    });
  }

  private static formatErrors(errors: ValidationError[]): string[] {
    return errors.reduce((acc: string[], err: ValidationError) => {
      if (err.constraints) {
        acc.push(...Object.values(err.constraints));
      }
      if (err.children?.length) {
        acc.push(...ApiValidationPipe.formatErrors(err.children));
      }
      return acc;
    }, []);
  }
}
