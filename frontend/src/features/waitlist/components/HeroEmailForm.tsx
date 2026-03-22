import { useForm, useStore } from "@tanstack/react-form";

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import { emailSchema } from "../validation";
import { blurValidators, getFieldError } from "./form-utils";

/** Custom event name shared between HeroEmailForm and WaitlistForm. */
export const EMAIL_SUBMITTED_EVENT = "qualty:email-submitted";

/**
 * Email input form used in the Hero section.
 *
 * Validates with {@link emailSchema} (Zod), then dispatches a custom
 * DOM event carrying the email so the WaitlistForm can pre-fill it
 * without prop drilling. Smooth-scrolls to the `#early-access` anchor.
 */
export const HeroEmailForm: React.FC = () => {
  const form = useForm({
    defaultValues: { email: "" },
    onSubmit: ({ value }) => {
      window.dispatchEvent(new CustomEvent(EMAIL_SUBMITTED_EVENT, { detail: { email: value.email } }));
      document.getElementById("early-access")?.scrollIntoView({ behavior: "smooth" });
    },
  });

  const submissionAttempts = useStore(form.store, (s) => s.submissionAttempts);

  return (
    <>
      {/* noValidate disables browser validation tooltips */}
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          form.handleSubmit();
        }}
        className="mb-3 flex w-full max-w-md flex-col gap-2 sm:flex-row"
      >
        <form.Field name="email" validators={{ ...blurValidators(emailSchema), onSubmit: emailSchema }}>
          {(field) => {
            const error = getFieldError(field, submissionAttempts);
            return (
              <div className="w-full">
                <Input
                  type="email"
                  placeholder="Enter your email to continue"
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                  onBlur={field.handleBlur}
                  aria-invalid={!!error}
                  className={cn(
                    "h-12 w-full rounded-lg bg-[#111111]/55 px-4 text-white placeholder:text-white/40",
                    error
                      ? "border-red-400/50 focus-visible:border-red-400/70"
                      : "focus-visible:border-brand border-white/12",
                  )}
                />
                <FieldError message={error} />
              </div>
            );
          }}
        </form.Field>
        <Button
          type="submit"
          className="h-12 w-full shrink-0 cursor-pointer rounded-lg bg-white px-6 font-medium text-black
            hover:bg-white/90 sm:w-auto"
        >
          Sign up
        </Button>
      </form>

      <p className="ml-1 font-mono text-[10px] tracking-[0.2em] text-white/45 uppercase">
        We'll take you to the full early access form.
      </p>
    </>
  );
};
