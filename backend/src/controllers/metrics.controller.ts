import { Controller, Get, Header } from '@nestjs/common';

import { renderPrometheusMetrics } from '../infrastructure/metrics/metrics-registry';

/** Serves Prometheus metrics at `GET /api/v1/metrics`. */
@Controller('metrics')
export class MetricsController {
  @Get()
  @Header('Content-Type', 'text/plain; version=0.0.4')
  async getMetrics(): Promise<string> {
    return renderPrometheusMetrics();
  }
}
