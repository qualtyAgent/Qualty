import { Injectable, Logger } from '@nestjs/common';
import axios, { AxiosInstance } from 'axios';
import axiosRetry from 'axios-retry';

import { CONFIG } from '../config';
import { VerificationPipelineResult } from '../types/verification-pipeline';

// ── Error classes ──────────────────────────────────────────────────

/** The pipeline endpoint returned `{ success: false }`. */
export class PipelineExecutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PipelineExecutionError';
  }
}

/** The HTTP call to the pipeline endpoint failed after all retries. */
export class PipelineTriggerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PipelineTriggerError';
  }
}

// ── Response shape ─────────────────────────────────────────────────

interface PipelineRunResponse {
  success: boolean;
  result?: VerificationPipelineResult;
  error?: string;
}

// ── Service ────────────────────────────────────────────────────────

/** HTTP client for triggering the verification pipeline on the API backend. */
@Injectable()
export class MonitorHttpClientService {
  private readonly logger = new Logger(MonitorHttpClientService.name);
  private readonly client: AxiosInstance;

  constructor() {
    this.client = axios.create({
      baseURL: CONFIG.monitor.apiBaseUrl,
      timeout: 60_000,
      headers: {
        'X-Internal-Key': CONFIG.monitor.internalSecret,
        'Content-Type': 'application/json',
      },
    });

    axiosRetry(this.client, {
      retries: 3,
      retryDelay: axiosRetry.exponentialDelay,
      shouldResetTimeout: true,
      retryCondition: (error) =>
        axiosRetry.isNetworkError(error) || axiosRetry.isRetryableError(error) || error.code === 'ECONNABORTED',
    });
  }

  /**
   * Triggers the verification pipeline for a token via the API backend's internal endpoint.
   *
   * @throws {PipelineExecutionError} When the endpoint returns `{ success: false }`.
   * @throws {PipelineTriggerError} When the HTTP call fails after all retries.
   */
  async runPipeline(
    address: string,
    force: boolean,
    notifyDiscord: boolean,
    triggerSprinter: boolean,
  ): Promise<VerificationPipelineResult> {
    const url =
      `/api/v1/verifications/${address}/internal` +
      `?force=${force}&notifyDiscord=${notifyDiscord}&triggerSprinter=${triggerSprinter}`;

    try {
      const { data } = await this.client.post<PipelineRunResponse>(url);

      if (!data.success) {
        throw new PipelineExecutionError(data.error ?? 'Pipeline returned success: false with no error message');
      }

      return data.result!;
    } catch (error: any) {
      if (error instanceof PipelineExecutionError) throw error;

      this.logger.error(`Pipeline trigger failed for ${address}: ${error.message}`);
      throw new PipelineTriggerError(`Failed to trigger pipeline for ${address}: ${error.message}`);
    }
  }
}
