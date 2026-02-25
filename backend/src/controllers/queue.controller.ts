import { Controller, Get, NotFoundException, Param } from '@nestjs/common';

import { QueueJobSummary, QueueStatusResponse } from '../infrastructure/queue/queue.types';
import { QueueService } from '../services/queue.service';

/**
 * REST endpoints for the verification queue.
 * Returns JSON (not SSE) — the frontend polls these with TanStack Query.
 */
@Controller('queue')
export class QueueController {
  constructor(private readonly queueService: QueueService) {}

  /** `GET /api/v1/queue` — returns all active, waiting, and recently completed jobs. */
  @Get()
  async getQueueStatus(): Promise<QueueStatusResponse> {
    return this.queueService.getQueueStatus();
  }

  /** `GET /api/v1/queue/jobs/:jobId` — returns the status of a single job. */
  @Get('jobs/:jobId')
  async getJobStatus(@Param('jobId') jobId: string): Promise<QueueJobSummary> {
    const job = await this.queueService.getJobStatus(jobId);
    if (!job) throw new NotFoundException(`Job ${jobId} not found`);

    return job;
  }
}
