import { z } from "zod";

/**
 * Validate a single value against a Zod schema.
 * Returns the first error message, or `null` when valid.
 *
 * @example
 * const error = validateField(emailSchema, "bad");
 * // → "Please enter a valid email address."
 */
export const validateField = (schema: z.ZodType, value: unknown): string | null => {
  const result = schema.safeParse(value);
  if (result.success) return null;

  return result.error.issues[0].message;
};
