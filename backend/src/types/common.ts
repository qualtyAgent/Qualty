/** Callback for sending log messages to the client via SSE. */
export type LogFn = (message: string) => void;

/**
 * Callback for reporting claim-level progress during browser verification.
 * Called each time a claim finishes inside the concurrent pool, so the
 * BullMQ processor can call `job.updateProgress()` for frontend polling.
 */
export type ProgressFn = (completed: number, total: number) => void;

/** No-op logger for when log output isn't needed. */
export const noop: LogFn = () => {};
