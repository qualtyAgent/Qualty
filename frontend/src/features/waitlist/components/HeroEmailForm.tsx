import { type SubmitEvent, useState } from "react";

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { validateField } from "@/utils/validation";

import { emailSchema } from "../validation";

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
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  /* Track whether the user has interacted with the field (blur or submit) */
  const [touched, setTouched] = useState(false);

  /** Validate the email and update error state. Returns the error (or null). */
  const validateEmail = (value: string): string | null => {
    const err = validateField(emailSchema, value);
    setError(err);

    return err;
  };

  /** Show errors after the user leaves the field. */
  const handleBlur = (): void => {
    setTouched(true);
    validateEmail(email);
  };

  /** Clear the error as soon as the field becomes valid while typing. */
  const handleChange = (value: string): void => {
    setEmail(value);

    /* Only clear errors while typing — don't show new errors until blur/submit */
    if (touched && error) validateEmail(value);
  };

  /** Dispatch the email to the WaitlistForm and smooth-scroll to it. */
  const handleSubmit = (e: SubmitEvent<HTMLFormElement>): void => {
    e.preventDefault();
    setTouched(true);

    /* Run validation — bail if the email is invalid */
    if (validateEmail(email)) return;

    /* Fire a custom event carrying the entered email address */
    window.dispatchEvent(new CustomEvent(EMAIL_SUBMITTED_EVENT, { detail: { email } }));

    /* Scroll the early-access form into view */
    document.getElementById("early-access")?.scrollIntoView({ behavior: "smooth" });
  };

  /* Only show the error after the user has interacted with the field */
  const visibleError = touched ? error : null;

  return (
    <>
      {/* noValidate disables browser validation tooltips */}
      <form noValidate onSubmit={handleSubmit} className="mb-3 flex w-full max-w-md flex-col gap-2 sm:flex-row">
        <div className="w-full">
          <Input
            type="email"
            placeholder="Enter your email to continue"
            value={email}
            onChange={(e) => handleChange(e.target.value)}
            onBlur={handleBlur}
            aria-invalid={!!visibleError}
            className={cn(
              "h-12 w-full rounded-lg bg-[#111111]/55 px-4 text-white placeholder:text-white/40",
              visibleError
                ? "border-red-400/50 focus-visible:border-red-400/70"
                : "focus-visible:border-brand border-white/12",
            )}
          />
          <FieldError message={visibleError} />
        </div>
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
