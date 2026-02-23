/**
 * Helpers for reading typed, validated values from environment variables.
 */

/**
 * Reads an integer environment variable and rejects non-positive values.
 *
 * Looks up `process.env[name]`, parses it as a base-10 integer, and returns
 * the result only if it's a finite number greater than zero. Returns `fallback`
 * when the env var is missing, not a valid integer, or <= 0.
 *
 * @param name     - Environment variable name to read.
 * @param fallback - Value returned when the env var is missing or invalid.
 * @returns The parsed positive integer, or `fallback`.
 */
export const readPositiveIntEnv = (name: string, fallback: number): number => {
  const raw = Number.parseInt(process.env[name] || '', 10);
  if (!Number.isFinite(raw) || raw <= 0) return fallback;
  return raw;
};

/**
 * Reads a numeric environment variable and clamps it within [min, max].
 *
 * Looks up `process.env[name]`, parses it as a float, and constrains the
 * result to the given bounds. Returns `fallback` when the env var is missing
 * or not a valid number — so callers always get a safe, in-range value.
 *
 * @param name     - Environment variable name to read.
 * @param fallback - Value returned when the env var is missing or invalid.
 * @param min      - Lower bound (inclusive, default 0).
 * @param max      - Upper bound (inclusive, default 1).
 * @returns The parsed and clamped value, or `fallback`.
 */
export const readBoundedFloatEnv = (name: string, fallback: number, min = 0, max = 1): number => {
  const raw = Number.parseFloat(process.env[name] || '');
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, raw));
};
