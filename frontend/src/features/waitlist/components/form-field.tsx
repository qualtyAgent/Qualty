import type { AnyFieldApi } from "@tanstack/react-form";

import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import { getFieldError, inputBorder } from "./form-utils";

interface FormTextFieldProps {
  field: AnyFieldApi;
  label: string;
  placeholder: string;
  type?: string;
  disabled?: boolean;
  submissionAttempts?: number;
  inputRef?: React.Ref<HTMLInputElement>;
}

/** Reusable text field block wired to a TanStack Form field. */
export const FormTextField: React.FC<FormTextFieldProps> = ({
  field,
  label,
  placeholder,
  type = "text",
  disabled,
  submissionAttempts = 0,
  inputRef,
}) => {
  const error = getFieldError(field, submissionAttempts);

  return (
    <div>
      <label className="site-body-font mb-2 block text-sm font-medium text-white/80">
        {label} <span className="text-red-400">*</span>
      </label>
      <Input
        ref={inputRef}
        type={type}
        disabled={disabled}
        value={field.state.value}
        onChange={(e) => field.handleChange(e.target.value)}
        onBlur={field.handleBlur}
        aria-invalid={!!error}
        placeholder={placeholder}
        className={cn(
          "h-12 w-full rounded-lg bg-[#111111]/55 px-4 text-white placeholder:text-white/40",
          inputBorder(!!error),
        )}
      />
      <FieldError message={error} />
    </div>
  );
};
