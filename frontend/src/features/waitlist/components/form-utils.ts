import type { AnyFieldApi } from "@tanstack/react-form";
import type { z } from "zod";

/**
 * Extract the first visible error message from a TanStack Form field.
 *
 * Returns `null` when the field has no errors or the user hasn't interacted
 * with it yet. Errors become visible after the field is touched (blurred) or
 * after the first form submission attempt.
 */
export const getFieldError = (field: AnyFieldApi, submissionAttempts = 0): string | null => {
  if (!field.state.meta.isTouched && submissionAttempts === 0) return null;

  const firstError = field.state.meta.errors[0];
  if (!firstError) return null;

  /* Errors can be plain strings (from custom validators) or objects with
     a .message property (from Standard Schema / onSubmit form-level validators). */
  if (typeof firstError === "string") return firstError;
  return (firstError as { message?: string }).message ?? null;
};

/**
 * Validate a field value against a Zod schema.
 * Returns `undefined` when valid, or the first error message when invalid.
 */
const validateWith = (schema: z.ZodType, value: unknown): string | undefined => {
  const result = schema.safeParse(value);
  return result.success ? undefined : result.error.issues[0].message;
};

/**
 * Create field validators for the "validate on blur, clear on change" UX pattern.
 *
 * - `onBlur` runs the schema and shows errors when the field loses focus.
 * - `onChange` only re-validates when the field already has errors, clearing
 *   them as soon as the value becomes valid without showing new errors mid-typing.
 */
export const blurValidators = (
  schema: z.ZodType,
): {
  onBlur: ({ value }: { value: unknown }) => string | undefined;
  onChange: ({ value, fieldApi }: { value: unknown; fieldApi: AnyFieldApi }) => string | undefined;
} => ({
  onBlur: ({ value }: { value: unknown }) => validateWith(schema, value),
  onChange: ({ value, fieldApi }: { value: unknown; fieldApi: AnyFieldApi }) => {
    if (fieldApi.state.meta.errors.length === 0) return undefined;
    return validateWith(schema, value);
  },
});

/** Shared Tailwind classes for valid vs invalid input borders. */
export const inputBorder = (hasError: boolean): string =>
  hasError ? "border-red-400/50 focus-visible:border-red-400/70" : "border-white/12 focus-visible:border-brand";
