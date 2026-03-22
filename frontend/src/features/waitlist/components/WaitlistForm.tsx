import { useForm, useStore } from "@tanstack/react-form";
import { CheckCircle2, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { GOOGLE_SHEETS_WEBHOOK_URL } from "@/constants/api";
import { cn } from "@/lib/utils";

import { emailSchema, waitlistSchema } from "../validation";
import { FormTextField } from "./form-field";
import { blurValidators, getFieldError } from "./form-utils";
import { EMAIL_SUBMITTED_EVENT } from "./HeroEmailForm";

/** Scope-of-project options shown as checkboxes in the form. */
const SCOPE_OPTIONS = [
  "Wallet connection",
  "Transaction execution",
  "Token swaps",
  "NFT minting",
  "Staking / rewards",
  "Liquidity providing",
  "UI state confirmation",
  "Other",
] as const;

/**
 * Waitlist application form with Zod validation.
 *
 * Fields: email, personal X account, project name (all required),
 * plus a multi-select feature checklist (at least 1 required).
 *
 * On submit, POSTs to a Google Apps Script webhook (if configured via
 * `VITE_GOOGLE_SHEETS_WEBHOOK_URL`). Falls back to local-only success
 * state so dev works without a real sheet.
 *
 * Listens for {@link EMAIL_SUBMITTED_EVENT} from the HeroEmailForm
 * to pre-fill the email field and auto-focus the X handle input.
 */
export const WaitlistForm: React.FC = () => {
  const [submitted, setSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  /* Ref for auto-focusing the X handle field after the Hero email scroll */
  const xHandleInputRef = useRef<HTMLInputElement>(null);

  const form = useForm({
    defaultValues: { email: "", xHandle: "", project: "", features: [] as string[] },
    validators: { onSubmit: waitlistSchema },
    onSubmit: async ({ value }) => {
      setSubmitError(null);

      /* Build the payload — features sent as comma-separated string for the sheet */
      const payload = {
        email: value.email,
        xHandle: value.xHandle.replace(/^@/, ""),
        project: value.project,
        features: value.features.join(", "),
      };

      if (GOOGLE_SHEETS_WEBHOOK_URL) {
        try {
          /* POST to the Google Apps Script web-app endpoint.
             `no-cors` mode is used because Apps Script doesn't send proper
             CORS headers on the redirect — the browser sees an opaque response
             but the row still gets appended to the sheet. */
          const res = await fetch(GOOGLE_SHEETS_WEBHOOK_URL, {
            method: "POST",
            mode: "no-cors",
            headers: { "Content-Type": "text/plain" },
            body: JSON.stringify(payload),
          });

          /* In no-cors mode, res.type is "opaque" and status is always 0.
             We treat any non-error completion as success since the Apps Script
             will have received and processed the request. */
          if (res.type === "opaque" || res.ok) {
            setSubmitted(true);
          } else {
            setSubmitError("Something went wrong. Please try again.");
          }
        } catch {
          setSubmitError("Network error — please check your connection and try again.");
        }
      } else {
        /* No webhook configured — local-only success (development fallback) */
        setSubmitted(true);
      }
    },
  });

  const isSubmitting = useStore(form.store, (s) => s.isSubmitting);
  const submissionAttempts = useStore(form.store, (s) => s.submissionAttempts);

  /* Listen for the Hero section's email submission event so we can
     pre-fill the email field and auto-focus the X handle input. */
  useEffect(() => {
    const handleEmailSubmitted = (e: Event): void => {
      const { email } = (e as CustomEvent<{ email: string }>).detail;
      if (!email) return;

      form.setFieldValue("email", email);

      /* Focus the X handle field after the scroll animation completes */
      setTimeout(() => xHandleInputRef.current?.focus(), 800);
    };

    window.addEventListener(EMAIL_SUBMITTED_EVENT, handleEmailSubmitted);
    return () => window.removeEventListener(EMAIL_SUBMITTED_EVENT, handleEmailSubmitted);
  }, [form]);

  /* ── Success state — shown after form submission ────────────────── */
  if (submitted) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-center">
        <div
          className="mb-6 flex h-16 w-16 items-center justify-center rounded-full border border-emerald-500/20
            bg-emerald-500/10"
        >
          <CheckCircle2 className="h-8 w-8 text-emerald-400" />
        </div>
        <h3 className="site-body-font mb-2 text-base font-medium">You're on the list</h3>
        <p className="site-body-font text-white/50">We'll reach out when a spot opens up for your team.</p>
      </div>
    );
  }

  /* ── Form — noValidate disables all browser validation tooltips ── */
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      className="space-y-6"
    >
      {/* Email */}
      <form.Field name="email" validators={blurValidators(emailSchema)}>
        {(field) => (
          <FormTextField
            field={field}
            label="Email address"
            placeholder="you@company.com"
            type="email"
            disabled={isSubmitting}
            submissionAttempts={submissionAttempts}
          />
        )}
      </form.Field>

      {/* Personal X account */}
      <form.Field name="xHandle" validators={blurValidators(waitlistSchema.shape.xHandle)}>
        {(field) => (
          <FormTextField
            field={field}
            label="Personal X account"
            placeholder="e.g. qualty_agent"
            disabled={isSubmitting}
            submissionAttempts={submissionAttempts}
            inputRef={xHandleInputRef}
          />
        )}
      </form.Field>

      {/* Project name */}
      <form.Field name="project" validators={blurValidators(waitlistSchema.shape.project)}>
        {(field) => (
          <FormTextField
            field={field}
            label="Project name"
            placeholder="e.g. Qualty"
            disabled={isSubmitting}
            submissionAttempts={submissionAttempts}
          />
        )}
      </form.Field>

      {/* Scope — multi-select checklist */}
      <form.Field name="features" validators={blurValidators(waitlistSchema.shape.features)}>
        {(field) => {
          const error = getFieldError(field, submissionAttempts);
          return (
            <div>
              <label className="site-body-font mb-3 block text-sm font-medium text-white/80">
                Scope of your project <span className="text-red-400">*</span>
              </label>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {SCOPE_OPTIONS.map((feature) => {
                  const checked = (field.state.value as string[]).includes(feature);
                  return (
                    <label
                      key={feature}
                      className={cn(
                        "flex cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 transition-all",
                        checked
                          ? "border-brand/40 bg-brand/8 text-white"
                          : "border-white/10 bg-[#111111]/40 text-white/70 hover:border-white/20",
                        isSubmitting && "pointer-events-none opacity-60",
                      )}
                    >
                      {/* Custom checkbox — rounded square with brand fill when checked */}
                      <div
                        className={cn(
                          "flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded border transition-all",
                          checked ? "border-brand bg-brand" : "border-white/25 bg-transparent",
                        )}
                      >
                        {checked && (
                          /* Simple checkmark SVG */
                          <svg
                            viewBox="0 0 12 12"
                            className="h-3 w-3 text-white"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                          >
                            <path d="M2 6l3 3 5-5" />
                          </svg>
                        )}
                      </div>
                      <span className="site-body-font text-sm">{feature}</span>
                      {/* Hidden native checkbox for form semantics / accessibility */}
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={checked}
                        disabled={isSubmitting}
                        onChange={() => {
                          const current = field.state.value as string[];
                          const updated = checked ? current.filter((f) => f !== feature) : [...current, feature];
                          field.handleChange(updated);
                          field.handleBlur();
                        }}
                      />
                    </label>
                  );
                })}
              </div>
              <FieldError message={error} />
            </div>
          );
        }}
      </form.Field>

      {/* Network / submit error (shown on fetch failure) */}
      {submitError && <p className="site-body-font text-center text-sm text-red-400/80">{submitError}</p>}

      {/* Submit button */}
      <Button
        type="submit"
        disabled={isSubmitting}
        className="mt-4 h-12 w-full cursor-pointer rounded-lg bg-white px-6 font-medium text-black hover:bg-white/90
          disabled:opacity-50"
      >
        {isSubmitting ? (
          <span className="flex items-center justify-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            Submitting…
          </span>
        ) : (
          "Apply for Early Access"
        )}
      </Button>
    </form>
  );
};
