/**
 * Pure derived-state logic for TokenAddressForm.
 *
 * Extracted so the button-enable/disable/label state machine
 * can be tested without React rendering.
 */

/** All derived form-button state needed by the TokenAddressForm component. */
export interface FormButtonState {
  /** Whether the checkbox should be disabled (active scan in progress). */
  checkboxDisabled: boolean;
  /** Whether the submit button itself should be disabled. */
  buttonDisabled: boolean;
  /** The resolved label to display on the submit button. */
  buttonText: string;
}

/** Input for {@link deriveFormButtonState}. Props with defaults are optional — extra fields are ignored. */
export interface FormButtonInput {
  address: string;
  forceRescan: boolean;
  initialAddress?: string;
  disabled?: boolean;
  completed?: boolean;
  buttonLabel?: string;
  actionLabel?: string;
  /** Allow extra props (e.g. spreading component props directly). */
  [key: string]: unknown;
}

/**
 * Computes the derived button state from the form's current values and parent props.
 *
 * @example
 * const state = deriveFormButtonState({ address: "abc", forceRescan: false });
 */
export const deriveFormButtonState = ({
  address,
  initialAddress = "",
  forceRescan,
  disabled = false,
  completed = false,
  buttonLabel = "Verify Token",
  actionLabel,
}: FormButtonInput): FormButtonState => {
  // The user typed a different address than what was in the URL
  const addressChanged = address.trim() !== initialAddress;
  // User typed a new address OR checked force → override parent's disabled/completed
  const hasUserOverride = addressChanged || forceRescan;
  // If address changed, ignore parent disabled; otherwise pass it through
  const checkboxDisabled = addressChanged ? false : disabled;
  // Completed + no user override → button disabled (checkbox stays enabled)
  const buttonDisabled = checkboxDisabled || (!hasUserOverride && completed);
  // Override label when user is intending to re-scan
  const buttonText = hasUserOverride ? (actionLabel ?? buttonLabel) : buttonLabel;

  return { checkboxDisabled, buttonDisabled, buttonText };
};
