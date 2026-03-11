import { type SubmitEvent, useState } from "react";

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { emailFormat, required, validate } from "@/utils/validation";

/** Custom event name shared between Hero email input and EarlyAccess form. */
export const EMAIL_SUBMITTED_EVENT = "qualty:email-submitted";

/** Validation rules for the Hero email field — must be non-empty + valid format. */
const EMAIL_RULES = [required, emailFormat];

/**
 * Hero section — centered layout with a pulse badge, headline,
 * body copy, and an email input that scrolls to the early-access form.
 *
 * The email input dispatches a custom DOM event so the EarlyAccess form
 * can pre-fill the email field without prop drilling.
 */
export const Hero: React.FC = () => {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  /* Track whether the user has interacted with the field (blur or submit) */
  const [touched, setTouched] = useState(false);

  /** Validate the email and update error state. Returns the error (or null). */
  const validateEmail = (value: string): string | null => {
    const err = validate(value, EMAIL_RULES);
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

  /** Dispatch the email to the EarlyAccess form and smooth-scroll to it. */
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
    <section className="relative flex min-h-[calc(100vh-5rem)] flex-col justify-center overflow-hidden pt-24 lg:pt-32">
      {/* Blurred purple spotlight */}
      <div
        className="bg-brand/8 pointer-events-none absolute top-0 left-[60%] h-[400px] w-[800px] -translate-x-1/2
          rounded-full blur-[120px]"
      />

      <div className="relative z-10 mx-auto w-full max-w-7xl px-4 sm:px-6 md:px-8">
        <div className="max-w-4xl">
          {/* Headline */}
          <h1
            className="site-display-font mb-6 text-[clamp(1.75rem,4.6vw,3.6rem)] leading-[1.08] font-semibold
              tracking-[-0.02em] text-white"
          >
            <span className="block sm:whitespace-nowrap">Automated QA</span>
            <span className="text-brand block sm:whitespace-nowrap">for Web3 Applications</span>
          </h1>

          {/* Body copy */}
          <p className="site-body-font mb-5 max-w-2xl text-base leading-relaxed text-white/62 md:text-lg">
            <strong className="font-medium text-white">
              {"Qualty will perform full product QA adapted for Web3. "}
            </strong>
            Agents simulate real users interacting with your application — connecting wallets, executing transactions,
            and verifying critical product flows automatically.
          </p>
          <p className="site-body-font mb-8 max-w-2xl text-base leading-relaxed text-white/62 md:text-lg">
            Apply for developer access and early benefits.
          </p>

          {/* Email input + continue button — noValidate disables browser tooltips */}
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
        </div>
      </div>
    </section>
  );
};
