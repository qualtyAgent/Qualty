/** Callback for sending log messages to the client via SSE. */
export type LogFn = (message: string) => void;

/**
 * Callback for reporting claim-level progress during browser verification.
 * Called each time a claim finishes inside the concurrent pool, so the
 * BullMQ processor can call `job.updateProgress()` for frontend polling.
 */
export type ProgressFn = (completed: number, total: number) => void;

/** Pagination parameters for list queries. */
export interface PaginationParams {
  page: number;
  limit: number;
}
