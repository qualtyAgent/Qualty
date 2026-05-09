import { Controller, Get, UseGuards } from '@nestjs/common';
import { sql } from 'drizzle-orm';

import { InternalGuard } from '../infrastructure/guards/internal.guard';
import { InjectDrizzle } from '../infrastructure/persistence/drizzle.inject';
import { type DrizzleDB } from '../infrastructure/persistence/drizzle.provider';
import { ValkeyService } from '../infrastructure/valkey/valkey.service';
import { rejectAfter } from '../utils/timing';
import { PumpPortalService } from './pump-portal.service';

interface ReadinessResult {
  pumpPortal: 'connected' | 'reconnecting' | 'disconnected';
  /** Seconds since the last PumpPortal event; null if no connection has ever opened. */
  pumpPortalIdleSeconds: number | null;
  db: 'ok' | 'error';
  valkey: 'ok' | 'error';
}

/**
 * Health endpoints for the monitor process.
 *
 * Liveness (`GET /api/v1/health`) confirms the process is running.
 * Readiness (`GET /api/v1/health/readiness`) checks PumpPortal, DB, and Valkey
 * connectivity — protected by {@link InternalGuard}.
 */
@Controller('health')
export class MonitorHealthController {
  constructor(
    private readonly pumpPortalService: PumpPortalService,
    @InjectDrizzle() private readonly db: DrizzleDB,
    private readonly valkey: ValkeyService,
  ) {}

  /** Liveness check — returns 200 if the process is running. */
  @Get()
  check(): { status: string; uptime: number } {
    return { status: 'ok', uptime: Math.floor(process.uptime()) };
  }

  /**
   * Readiness check — verifies PumpPortal, DB, and Valkey connectivity.
   * Returns raw signals only and always responds 200; consumers re-derive
   * readiness themselves. Structured response with HTTP-status semantics
   * is tracked in #71.
   */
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

    return {
      pumpPortal: this.pumpPortalService.getConnectionStatus(),
      pumpPortalIdleSeconds: this.pumpPortalService.getIdleSeconds(),
      db: dbStatus,
      valkey: valkeyStatus,
    };
  }
}
