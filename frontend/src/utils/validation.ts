/**
 * Lightweight form validation utilities.
 *
 * Each rule is a function that takes a string value and returns an error
 * message (string) when invalid, or `null` when valid. `validate()` runs
 * a list of rules in order and returns the first error it encounters.
 *
 * @example
 * const error = validate(email, [required, emailFormat]);
 * // → null when valid, or "This field is required." / "Please enter a valid email address."
 */

/** A single validation rule — returns an error message or null. */
export type ValidationRule = (value: string) => string | null;

/** Fails when the value is empty or whitespace-only. */
export const required: ValidationRule = (v) => (v.trim() ? null : "This field is required.");

/**
 * Fails when the value doesn't look like a valid email address.
 * Uses a simple but practical regex — `user@domain.tld`.
 */
export const emailFormat: ValidationRule = (v) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) ? null : "Please enter a valid email address.";

/**
 * Run a list of rules against a value in order.
 * Returns the first error message encountered, or `null` when all rules pass.
 */
export const validate = (value: string, rules: ValidationRule[]): string | null => {
  for (const rule of rules) {
    const error = rule(value);
    if (error) return error;
  }
  return null;
};
