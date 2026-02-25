import apiClient from "../client";
import type { QueueJobSummary, QueueStatusResponse } from "../types";

/**
 * Fetches the full queue status — all active, waiting, and recently completed jobs.
 * Used by the dashboard queue section and polled every few seconds.
 */
export const fetchQueueStatus = async (): Promise<QueueStatusResponse> => {
  const { data } = await apiClient.get<QueueStatusResponse>("/queue");

  return data;
};

/**
 * Fetches the status of a single BullMQ job by ID.
 * Used by the verify page to poll job progress after stage 3 is enqueued.
 *
 * @param jobId - BullMQ job ID returned by the pipeline.
 */
export const fetchJobStatus = async (jobId: string): Promise<QueueJobSummary> => {
  const { data } = await apiClient.get<QueueJobSummary>(`/queue/jobs/${jobId}`);

  return data;
};
