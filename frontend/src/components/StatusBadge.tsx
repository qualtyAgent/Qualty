import { cn } from "@/lib/utils";

/**
 * Color variants for status badges. Maps semantic meanings to
 * consistent border + background + text class triplets.
 */
const VARIANT_CLASSES = {
  /** Green — positive outcomes like "verified" or "completed". */
  success: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
  /** Red — negative outcomes like "larp" or "failed". */
  danger: "border-red-500/35 bg-red-500/10 text-red-300",
  /** Amber — features that exist but don't work ("broken"). */
  warning: "border-amber-500/35 bg-amber-500/10 text-amber-300",
  /** Neutral gray — inconclusive states like "untestable". */
  muted: "border-white/20 bg-white/5 text-white/72",
  /** Purple — in-progress or waiting states. */
  purple: "border-purple-400/30 bg-purple-500/10 text-purple-200",
  /** Brighter purple — actively running states. */
  "purple-active": "border-purple-500/45 bg-purple-500/15 text-purple-200",
} as const;

export type StatusBadgeVariant = keyof typeof VARIANT_CLASSES;

interface StatusBadgeProps {
  /** Color variant controlling the border, background, and text color. */
  variant: StatusBadgeVariant;
  /** Extra classes for sizing, casing, padding overrides, etc. */
  className?: string;
  children: React.ReactNode;
}

/**
 * Pill-shaped status badge with consistent color theming.
 * The base provides border + rounded + inline-flex layout; consumers
 * pass `className` for size/padding tweaks specific to their context.
 */
export const StatusBadge: React.FC<StatusBadgeProps> = ({ variant, className, children }) => (
  <span className={cn("inline-flex items-center rounded-md border font-medium", VARIANT_CLASSES[variant], className)}>
    {children}
  </span>
);
