import { CheckCircle2, Loader2 } from "lucide-react";
import { type SubmitEvent, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { GOOGLE_SHEETS_WEBHOOK_URL } from "@/constants/api";
import { cn } from "@/lib/utils";
import { emailFormat, required, validate, type ValidationRule } from "@/utils/validation";

import { EMAIL_SUBMITTED_EVENT } from "./Hero";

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

/** Shape of the waitlist form state. */
interface WaitlistFormData {
  email: string;
  xHandle: string;
  project: string;
  features: string[];
}

/** Validation rules per text field — maps field name → rule list. */
const FIELD_RULES: Record<string, ValidationRule[]> = {
  email: [required, emailFormat],
  xHandle: [required],
  project: [required],
};

/** Shared Tailwind classes for valid vs invalid input borders. */
const inputBorder = (hasError: boolean): string =>
  hasError ? "border-red-400/50 focus-visible:ring-red-400/25" : "border-white/12 focus-visible:ring-white/20";

/**
 * Early-access form section anchored at `#early-access`.
 *
 * Fields: email (required), personal X account (required), project name (required),
 * features (multi-select checklist, at least 1 required).
 *
 * On submit the form POSTs to a Google Apps Script webhook (if configured via
 * `VITE_GOOGLE_SHEETS_WEBHOOK_URL`). When the env var is unset the form falls
 * back to a local-only success state so dev still works without a real sheet.
 *
 * The Hero email input dispatches a custom DOM event to pre-fill the email here.
 */
export const EarlyAccess: React.FC = () => {
  const [formData, setFormData] = useState<WaitlistFormData>({
    email: "",
    xHandle: "",
    project: "",
    features: [],
  });
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  /* Per-field error messages — only populated after the field is touched */
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | null>>({});
  /* Tracks which fields have been blurred or attempted via submit */
  const [touched, setTouched] = useState<Set<string>>(new Set());

  /* Ref for auto-focusing the X handle field after the Hero email scroll */
  const xHandleInputRef = useRef<HTMLInputElement>(null);

  /* Listen for the Hero section's email submission event so we can
     pre-fill the email field and auto-focus the X handle input. */
  useEffect(() => {
    const handleEmailSubmitted = (e: Event): void => {
      const { email } = (e as CustomEvent<{ email: string }>).detail;
      if (!email) return;

      setFormData((prev) => ({ ...prev, email }));

      /* Focus the X handle field after the scroll animation completes */
      setTimeout(() => xHandleInputRef.current?.focus(), 800);
    };

    window.addEventListener(EMAIL_SUBMITTED_EVENT, handleEmailSubmitted);
    return () => window.removeEventListener(EMAIL_SUBMITTED_EVENT, handleEmailSubmitted);
  }, []);

  /** Validate a single text field and update its error state. Returns the error. */
  const validateField = (name: string, value: string): string | null => {
    const rules = FIELD_RULES[name];
    if (!rules) return null;
    const error = validate(value, rules);
    setFieldErrors((prev) => ({ ...prev, [name]: error }));
    return error;
  };

  /** Mark a field as touched on blur and run its validation. */
  const handleBlur = (name: string, value: string): void => {
    setTouched((prev) => new Set(prev).add(name));
    validateField(name, value);
  };

  /** Update a text field value — clears its error while typing if already touched. */
  const handleFieldChange = (name: keyof WaitlistFormData, value: string): void => {
    setFormData((prev) => ({ ...prev, [name]: value }));
    /* Only clear errors reactively — don't show new errors until blur/submit */
    if (touched.has(name) && fieldErrors[name]) validateField(name, value);
  };

  /** Toggle a feature in the selected features array. */
  const toggleFeature = (feature: string): void => {
    setFormData((prev) => {
      const already = prev.features.includes(feature);
      return {
        ...prev,
        features: already
          ? /* Remove the feature if it was already selected */
            prev.features.filter((f) => f !== feature)
          : /* Add the feature to the list */
            [...prev.features, feature],
      };
    });
    /* Clear the features error once at least one is checked */
    if (touched.has("features")) {
      setFieldErrors((prev) => ({ ...prev, features: null }));
    }
  };

  /**
   * Validate every field at once — used on submit.
   * Marks all fields as touched and returns true when the form is valid.
   */
  const validateAll = (): boolean => {
    /* Touch every field so errors become visible */
    const allFields = new Set(["email", "xHandle", "project", "features"]);
    setTouched(allFields);

    /* Validate text fields */
    const errors: Record<string, string | null> = {};
    for (const name of Object.keys(FIELD_RULES)) {
      errors[name] = validate(formData[name as keyof WaitlistFormData] as string, FIELD_RULES[name]);
    }

    /* Validate features checklist */
    errors.features = formData.features.length > 0 ? null : "Please select at least one option.";

    setFieldErrors(errors);
    return Object.values(errors).every((e) => e === null);
  };

  /**
   * Submit handler — validates all fields, then POSTs to the Google Sheets
   * webhook when configured or falls back to a local-only success state.
   */
  const handleSubmit = async (e: SubmitEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    if (submitting) return;

    /* Run full validation — bail if anything is invalid */
    if (!validateAll()) return;

    /* Clear any previous network error */
    setSubmitError(null);
    setSubmitting(true);

    /* Build the payload — features sent as comma-separated string for the sheet */
    const payload = {
      email: formData.email,
      xHandle: formData.xHandle,
      project: formData.project,
      features: formData.features.join(", "),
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

    setSubmitting(false);
  };

  /** Helper — returns the visible error for a field (only after it's been touched). */
  const errorFor = (name: string): string | null => (touched.has(name) ? (fieldErrors[name] ?? null) : null);

  return (
    <section id="early-access" className="relative scroll-mt-24 overflow-hidden py-14 lg:py-24">
      <div className="relative z-10 mx-auto max-w-3xl px-4 sm:px-6">
        <div
          className="bg-surface-0/50 rounded-2xl border border-white/15 p-6 shadow-2xl backdrop-blur-xl md:p-8 lg:p-12"
        >
          {/* Section header */}
          <div className="mb-8 text-center md:mb-10">
            <h2
              className="site-display-font mb-3 text-[clamp(1rem,0.98vw,1.24rem)] font-semibold tracking-[-0.01em]
                text-white md:mb-4"
            >
              Complete your application.
            </h2>
            <p className="site-body-font text-sm text-white/62 md:text-base">
              We're inviting a small group of developer teams to help shape the first version of Qualty.
            </p>
          </div>

          {submitted ? (
            /* Success state — shown after form submission */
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
          ) : (
            /* Form — noValidate disables all browser validation tooltips */
            <form noValidate onSubmit={handleSubmit} className="space-y-6">
              {/* Email */}
              <div>
                <label className="site-body-font mb-2 block text-sm font-medium text-white/80">
                  Email address <span className="text-red-400">*</span>
                </label>
                <Input
                  type="email"
                  disabled={submitting}
                  value={formData.email}
                  onChange={(e) => handleFieldChange("email", e.target.value)}
                  onBlur={() => handleBlur("email", formData.email)}
                  aria-invalid={!!errorFor("email")}
                  placeholder="you@company.com"
                  className={cn(
                    "h-12 w-full rounded-lg bg-[#111111]/55 px-4 text-white placeholder:text-white/40",
                    inputBorder(!!errorFor("email")),
                  )}
                />
                <FieldError message={errorFor("email")} />
              </div>

              {/* Personal X account */}
              <div>
                <label className="site-body-font mb-2 block text-sm font-medium text-white/80">
                  Personal X account <span className="text-red-400">*</span>
                </label>
                <Input
                  ref={xHandleInputRef}
                  type="text"
                  disabled={submitting}
                  value={formData.xHandle}
                  onChange={(e) => handleFieldChange("xHandle", e.target.value)}
                  onBlur={() => handleBlur("xHandle", formData.xHandle)}
                  aria-invalid={!!errorFor("xHandle")}
                  placeholder="@handle"
                  className={cn(
                    "h-12 w-full rounded-lg bg-[#111111]/55 px-4 text-white placeholder:text-white/40",
                    inputBorder(!!errorFor("xHandle")),
                  )}
                />
                <FieldError message={errorFor("xHandle")} />
              </div>

              {/* Project name */}
              <div>
                <label className="site-body-font mb-2 block text-sm font-medium text-white/80">
                  Project name <span className="text-red-400">*</span>
                </label>
                <Input
                  type="text"
                  disabled={submitting}
                  value={formData.project}
                  onChange={(e) => handleFieldChange("project", e.target.value)}
                  onBlur={() => handleBlur("project", formData.project)}
                  aria-invalid={!!errorFor("project")}
                  placeholder="e.g. Acme Corp"
                  className={cn(
                    "h-12 w-full rounded-lg bg-[#111111]/55 px-4 text-white placeholder:text-white/40",
                    inputBorder(!!errorFor("project")),
                  )}
                />
                <FieldError message={errorFor("project")} />
              </div>

              {/* Scope — multi-select checklist */}
              <div>
                <label className="site-body-font mb-3 block text-sm font-medium text-white/80">
                  Scope of your project <span className="text-red-400">*</span>
                </label>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {SCOPE_OPTIONS.map((feature) => {
                    const checked = formData.features.includes(feature);
                    return (
                      <label
                        key={feature}
                        className={cn(
                          "flex cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 transition-all",
                          checked
                            ? "border-brand/40 bg-brand/8 text-white"
                            : "border-white/10 bg-[#111111]/40 text-white/70 hover:border-white/20",
                          submitting && "pointer-events-none opacity-60",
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
                          disabled={submitting}
                          onChange={() => toggleFeature(feature)}
                        />
                      </label>
                    );
                  })}
                </div>
                <FieldError message={errorFor("features")} />
              </div>

              {/* Network / submit error (shown on fetch failure) */}
              {submitError && <p className="site-body-font text-center text-sm text-red-400/80">{submitError}</p>}

              {/* Submit button */}
              <Button
                type="submit"
                disabled={submitting}
                className="mt-4 h-12 w-full rounded-lg bg-white px-6 font-medium text-black hover:bg-white/90
                  disabled:opacity-50"
              >
                {submitting ? (
                  <span className="flex items-center justify-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Submitting…
                  </span>
                ) : (
                  "Apply for Early Access"
                )}
              </Button>
            </form>
          )}
        </div>
      </div>
    </section>
  );
};
