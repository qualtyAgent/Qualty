import { Controller, Get } from '@nestjs/common';

// ====================================================================
// Health Check Controller
// ====================================================================
// Simple liveness endpoint that returns { status: "ok" }.
// Useful for load balancers, uptime monitors, and container orchestrators
// (e.g. Docker HEALTHCHECK, Kubernetes liveness probe) to confirm the
// server is running and able to handle requests.
// ====================================================================

@Controller('health')
export class HealthController {
  // GET /api/v1/health — returns a plain JSON object indicating the server is alive
  @Get()
  check(): { status: string } {
    return { status: 'ok' };
  }
}
