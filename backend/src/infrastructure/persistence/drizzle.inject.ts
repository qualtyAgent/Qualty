import { Inject } from '@nestjs/common';

import { DRIZZLE_DB } from './drizzle.provider';

/** Shorthand parameter decorator for injecting the Drizzle database instance. */
export const InjectDrizzle = (): ParameterDecorator => Inject(DRIZZLE_DB);
