import { Controller, Get, Res } from '@nestjs/common';
import { Response } from 'express';

import { registry } from '../infrastructure/metrics/prometheus';

/** Serves Prometheus metrics at `GET /api/v1/metrics`. */
@Controller('metrics')
export class MetricsController {
  /**
   * `passthrough: true` lets us set headers dynamically while still using
   * NestJS's return-value-based response handling (no manual `res.send()`).
   */
  @Get()
  async getMetrics(@Res({ passthrough: true }) res: Response): Promise<string> {
    // Use prom-client's content type instead of hardcoding — stays in sync
    // if the library ever changes format (e.g. OpenMetrics).
    res.setHeader('Content-Type', registry.contentType);

    return registry.metrics();
  }
}
