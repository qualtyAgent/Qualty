import type { AnyFieldApi } from "@tanstack/react-form";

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

  return (firstError as { message?: string }).message ?? null;
};

/** Shared Tailwind classes for valid vs invalid input borders. */
export const inputBorder = (hasError: boolean): string =>
  hasError ? "border-red-400/50 focus-visible:border-red-400/70" : "border-white/12 focus-visible:border-brand";
