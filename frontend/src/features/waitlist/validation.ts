/**
 * Zod schemas for the waitlist forms.
 *
 * `waitlistSchema` is the single source of truth for all waitlist field rules.
 * `emailSchema` is extracted via `.shape` for the Hero email-only input.
 */

import { z } from "zod";

/** Full waitlist form schema — used by {@link WaitlistForm}. */
export const waitlistSchema = z.object({
  email: z.string().min(1, "This field is required.").pipe(z.email("Please enter a valid email address.")),
  xHandle: z.string().min(1, "This field is required."),
  project: z.string().min(1, "This field is required."),
  features: z.array(z.string()).min(1, "Please select at least one option."),
});

/** Email-only schema — used by {@link HeroEmailForm}. */
export const emailSchema = waitlistSchema.shape.email;
