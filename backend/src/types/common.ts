/** Callback for sending log messages to the client via SSE. */
export type LogFn = (message: string) => void;

/** No-op logger for when log output isn't needed. */
export const noop: LogFn = () => {};
