/**
 * Helpers for parsing and validating raw values (strings, env vars, etc.).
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

/**
 * Parses a string as a base-10 integer with a fallback.
 * Returns `fallback` when the value is missing, empty, or not a valid integer.
 *
 * @param value    - Raw string to parse (typically from `process.env`).
 * @param fallback - Value returned when the input is missing or invalid.
 *
 * @example
 * parseInt('42', 0);       // 42
 * parseInt(undefined, 10); // 10
 * parseInt('abc', 5);      // 5
 */
export const parseInt = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

/**
 * Parses a raw string as a float and clamps it within [min, max].
 * Returns `undefined` when the value is missing or not a valid number —
 * useful for optional numeric config where "not set" is meaningful.
 *
 * @param value - Raw string to parse (typically from `process.env`).
 * @param min   - Lower bound (inclusive, default 0).
 * @param max   - Upper bound (inclusive, default 1).
 * @returns The parsed and clamped value, or `undefined`.
 *
 * @example
 * parseClampedFloat('0.5');       // 0.5
 * parseClampedFloat('1.5');       // 1 (clamped)
 * parseClampedFloat(undefined);   // undefined
 */
export const parseClampedFloat = (value: string | undefined, min = 0, max = 1): number | undefined => {
  if (!value) return undefined;

  const parsed = Number.parseFloat(value);
  if (!Number.isFinite(parsed)) return undefined;

  return Math.min(max, Math.max(min, parsed));
};
