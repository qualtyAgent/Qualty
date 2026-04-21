import type React from "react";

import type { StatusBadgeVariant } from "./verdictMapping";

/**
 * Solid-filled pill used throughout the Qualty overlay.
 *
 * Mockup uses saturated green/red/amber with high-contrast text — no translucent
 * bg like the main `qualty.io` app. Visual variants match the statuses returned
 * by the public API; mapping helpers live in `verdictMapping.ts`.
 */

const VARIANT_CLASSES: Record<StatusBadgeVariant, string> = {
  verified: "bg-[color:var(--color-verified-bg)] text-[color:var(--color-verified-fg)]",
  larp: "bg-[color:var(--color-larp-bg)] text-[color:var(--color-larp-fg)]",
  broken: "bg-[color:var(--color-broken-bg)] text-[color:var(--color-broken-fg)]",
  muted: "bg-[color:var(--color-muted-bg)] text-[color:var(--color-muted-fg)]",
  pending: "bg-[color:var(--color-brand-muted)] text-[color:var(--color-brand)]",
};

export interface StatusBadgeProps {
  variant: StatusBadgeVariant;
  children: React.ReactNode;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({ variant, children }) => (
  <span
    className={`inline-flex items-center justify-center rounded-md px-3 py-1.5 text-xs font-semibold tracking-wide
      whitespace-nowrap ${VARIANT_CLASSES[variant]}`}
  >
    {children}
  </span>
);
