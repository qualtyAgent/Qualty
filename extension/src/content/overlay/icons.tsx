import type React from "react";

/**
 * Shared inline SVG icons for the overlay card.
 *
 * Kept in one file so ScanCard and NotVerifiedCard can both import them
 * without duplicating path data. Each icon defaults to `currentColor` so
 * consumers control the hue via Tailwind text utilities.
 */

interface IconProps {
  className?: string;
}

/** Tick glyph used inside verified pills and quick-check "Yes" rows. */
export const CheckIcon: React.FC<IconProps> = ({ className }) => (
  <svg
    className={className}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="3"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <polyline points="5 13 10 18 19 7" />
  </svg>
);

/** Cross glyph used inside LARP pills and quick-check "No" rows. */
export const CrossIcon: React.FC<IconProps> = ({ className }) => (
  <svg
    className={className}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="3"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <line x1="6" y1="6" x2="18" y2="18" />
    <line x1="18" y1="6" x2="6" y2="18" />
  </svg>
);

/** Purple shield rendered next to the "Qualty verification" header. */
export const ShieldIcon: React.FC<IconProps> = ({ className }) => (
  <svg
    className={className}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 3 4 6v6c0 5 3.5 8.5 8 9 4.5-.5 8-4 8-9V6l-8-3Z" />
  </svg>
);

/** Right-pointing arrow used in the card footer links. */
export const ArrowIcon: React.FC<IconProps> = ({ className }) => (
  <svg
    className={className}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <line x1="5" y1="12" x2="19" y2="12" />
    <polyline points="13 6 19 12 13 18" />
  </svg>
);

/** Dashed open circle used inside the "NOT VERIFIED" pill — hints at a pending state. */
export const DashedCircleIcon: React.FC<IconProps> = ({ className }) => (
  <svg
    className={className}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeDasharray="3 3"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="9" />
  </svg>
);

/** Spinning 3/4 arc used inside the "PENDING" pill — signals active work. */
export const SpinnerIcon: React.FC<IconProps> = ({ className }) => (
  <svg
    className={className}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.5"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <path d="M21 12a9 9 0 1 1-6.2-8.55" />
  </svg>
);
