import { Controller, Get, UseGuards } from '@nestjs/common';
import { sql } from 'drizzle-orm';

import { rejectAfter } from '../../utils/timing';
import { InternalGuard } from '../guards/internal.guard';
import { InjectDrizzle } from '../persistence/drizzle.inject';
import { type DrizzleDB } from '../persistence/drizzle.provider';
import { ValkeyService } from '../valkey/valkey.service';

interface ReadinessResult {
  db: 'ok' | 'error';
  valkey: 'ok' | 'error';
}

/**
 * Health endpoints for the API backend.
 *
 * Liveness (`GET /api/v1/health`) confirms the process is running.
 * Readiness (`GET /api/v1/health/readiness`) checks DB and Valkey
 * connectivity — protected by {@link InternalGuard}.
 */
@Controller('health')
export class HealthController {
  constructor(
    @InjectDrizzle() private readonly db: DrizzleDB,
    private readonly valkey: ValkeyService,
  ) {}

  /** Liveness check — returns 200 if the server is running. */
  @Get()
  check(): { status: string } {
    return { status: 'ok' };
  }

  /** Readiness check — verifies DB and Valkey connectivity. */
  @UseGuards(InternalGuard)
  @Get('readiness')
  async readiness(): Promise<ReadinessResult> {
    const [dbStatus, valkeyStatus] = await Promise.all([
      Promise.race([this.db.execute(sql`SELECT 1`), rejectAfter(2000)])
        .then(() => 'ok' as const)
        .catch(() => 'error' as const),
      Promise.race([this.valkey.client.ping(), rejectAfter(2000)])
        .then(() => 'ok' as const)
        .catch(() => 'error' as const),
    ]);

    return { db: dbStatus, valkey: valkeyStatus };
  }
}
