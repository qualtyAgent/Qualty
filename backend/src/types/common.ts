export type LogFn = (message: string) => void;

export const noop: LogFn = () => {};
