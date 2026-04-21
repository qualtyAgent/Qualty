import type React from "react";

import type { StatusBadgeVariant } from "./verdictMapping";

/**
 * Verdict pill used in ScanCard's Verification summary.
 *
 * Tinted fill + coloured ring (not saturated solid) so stacked pills feel calm
 * rather than neon, and the checkmark/cross glyph inside stays the focal point.
 */

const VARIANT_CLASSES: Record<StatusBadgeVariant, string> = {
  verified: [
    "bg-[color:var(--color-verified-bg)]",
    "text-[color:var(--color-verified-fg)]",
    "ring-1 ring-[color:var(--color-verified-ring)]",
  ].join(" "),
  larp: [
    "bg-[color:var(--color-larp-bg)]",
    "text-[color:var(--color-larp-fg)]",
    "ring-1 ring-[color:var(--color-larp-ring)]",
  ].join(" "),
  broken: [
    "bg-[color:var(--color-broken-bg)]",
    "text-[color:var(--color-broken-fg)]",
    "ring-1 ring-[color:var(--color-broken-ring)]",
  ].join(" "),
  muted: "bg-[color:var(--color-muted-bg)] text-[color:var(--color-muted-fg)] ring-1 ring-white/10",
  pending: [
    "bg-[color:var(--color-brand-muted)]",
    "text-[color:var(--color-brand-soft)]",
    "ring-1 ring-[color:var(--color-brand)]/30",
  ].join(" "),
};

export interface StatusBadgeProps {
  variant: StatusBadgeVariant;
  children: React.ReactNode;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({ variant, children }) => (
  <span
    className={`inline-flex min-w-[104px] items-center justify-center rounded-md px-2 py-[5px] text-[10.5px]
      font-semibold tracking-[0.08em] whitespace-nowrap ${VARIANT_CLASSES[variant]}`}
  >
    {children}
  </span>
);
