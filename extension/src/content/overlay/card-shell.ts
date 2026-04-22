import type { CSSProperties } from "react";

/**
 * Shared shell styling for every overlay card (ScanCard, NotVerifiedCard,
 * InProgressCard). Split into Tailwind classes + an inline-style block:
 *
 * - Classes cover size, rounding, bg, text color, overflow-clip.
 * - The style block carries the **border + multi-layer box-shadow** as plain
 *   CSS because Tailwind v4's arbitrary-value parser didn't compile a
 *   `shadow-[0_0_0_1.5px_…,0_24px_60px_…,inset_0_1px_…]` class with
 *   mixed comma-separated shadows + the `inset` keyword — the output silently
 *   dropped the whole utility. Plain inline style is guaranteed to render.
 */
export const CARD_SHELL_CLASSES = "w-[360px] overflow-hidden rounded-2xl bg-[color:var(--color-surface-1)] text-white";

export const CARD_SHELL_STYLE: CSSProperties = {
  border: "1.5px solid rgba(255, 255, 255, 0.16)",
  boxShadow: [
    "0 24px 60px -20px rgba(0, 0, 0, 0.7)",
    "0 2px 8px rgba(0, 0, 0, 0.4)",
    "inset 0 1px 0 rgba(255, 255, 255, 0.04)",
  ].join(", "),
};

/** Muted divider between sections inside a card. Matches the card border hue. */
export const CARD_DIVIDER_CLASSES = "h-px bg-white/[0.06]";

/** Uppercase section caption ("VERIFICATION SUMMARY", "QUICK CHECKS", etc.). */
export const CARD_SECTION_HEADER_CLASSES = "text-[10.5px] font-semibold tracking-[0.22em] text-white/45 uppercase";
