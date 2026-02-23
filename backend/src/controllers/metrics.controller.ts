import { Controller, Get, Header } from '@nestjs/common';

import { renderBrowserAgentPrometheusMetrics } from '../services/browser-agent/metrics';

@Controller('metrics')
export class MetricsController {
  @Get()
  @Header('Content-Type', 'text/plain; version=0.0.4')
  async getMetrics(): Promise<string> {
    return renderBrowserAgentPrometheusMetrics();
  }
}
