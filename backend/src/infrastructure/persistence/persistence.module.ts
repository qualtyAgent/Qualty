import { Global, Module } from '@nestjs/common';

import { drizzleProvider } from './drizzle.provider';

/**
 * @module infrastructure/persistence
 *
 * Global persistence module — provides the Drizzle database instance to the
 * entire application. Repositories inject `DRIZZLE_DB` directly via
 * `@InjectDrizzle()` — no per-module registration needed.
 */
@Global()
@Module({
  providers: [drizzleProvider],
  exports: [drizzleProvider],
})
export class PersistenceModule {}
