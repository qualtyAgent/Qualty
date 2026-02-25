/**
 * Formats milliseconds into a human-readable duration string.
 *
 * @example
 * formatDurationMs(1500)    // "1.5s"
 * formatDurationMs(65000)   // "1m 5s"
 * formatDurationMs(3723000) // "62m 3s"
 */
export const formatDurationMs = (ms: number): string => {
  const totalSeconds = ms / 1000;

  if (totalSeconds < 60) {
    return `${totalSeconds.toFixed(1)}s`;
  }

  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.round(totalSeconds % 60);
  return `${minutes}m ${seconds}s`;
};
