import { AlertCircle } from "lucide-react";

interface FieldErrorProps {
  /** Error message to display. When null/undefined the component renders nothing. */
  message?: string | null;
}

/**
 * Inline validation error displayed below a form field.
 *
 * Renders a small icon + message in a muted red that fits the dark theme.
 * Uses `tw-animate-css` fade-in for a smooth entrance.
 */
export const FieldError: React.FC<FieldErrorProps> = ({ message }) => {
  if (!message) return null;

  return (
    <p className="animate-in fade-in mt-2 flex items-center gap-1.5 text-sm text-red-400/80 duration-200">
      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
      <span>{message}</span>
    </p>
  );
};
