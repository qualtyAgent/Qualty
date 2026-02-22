import React from "react";

// ============================================
// NoSocialsNotice.tsx — "No socials found" display card
// ============================================
// Shown in place of the TwitterClaims component when the token has no
// linked X/Twitter account. Provides a clear, styled notice that matches
// the rest of the scan result cards (surface-2 background, rounded-2xl, etc.).
//
// Also shown when the token has no socials at all (no Twitter, no Telegram).


// ============================================
// Props — accepts the token so we can check which socials are missing
// ============================================
interface NoSocialsNoticeProps {
  // Whether the token has a linked Twitter/X account
  hasTwitter: boolean;
  // Whether the token has a linked Telegram group
  hasTelegram: boolean;
}

// ============================================
// LinkOffIcon — inline SVG for a "broken link" / "disconnected" icon
// ============================================
// Simple chain-link icon with a break in the middle to convey "no connection".
// Kept as a local component so we don't need an icon library dependency.
const LinkOffIcon: React.FC = () => (
  <svg
    width="24"
    height="24"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="text-purple-300"
  >
    {/* Left half of a chain link */}
    <path d="M9 17H7A5 5 0 0 1 7 7" />
    {/* Right half of a chain link */}
    <path d="M15 7h2a5 5 0 0 1 4 8" />
    {/* Diagonal slash indicating "off" / "broken" */}
    <line x1="3" y1="3" x2="21" y2="21" />
  </svg>
);

// ============================================
// NoSocialsNotice — Main export
// ============================================
export const NoSocialsNotice: React.FC<NoSocialsNoticeProps> = ({ hasTwitter, hasTelegram }) => {
  // Determine which socials are missing so we can tailor the message.
  // If BOTH are missing, say "no socials". If only Twitter is missing, be specific.
  const noSocialsAtAll = !hasTwitter && !hasTelegram;

  return (
    <div className="bg-surface-2 mt-3 rounded-2xl border border-white/12 p-6">
      <div className="flex flex-col items-center text-center">
        {/* Icon container — subtle circular background */}
        <div
          className="mb-3 flex h-11 w-11 items-center justify-center rounded-full border border-purple-500/35 bg-black"
        >
          <LinkOffIcon />
        </div>

        {/* Heading — what happened */}
        <h3 className="mb-1 text-sm font-semibold text-white">
          {noSocialsAtAll ? "No Socials Found" : "No X/Twitter Account"}
        </h3>

        {/* Description — why it matters and what was skipped */}
        <p className="max-w-sm text-[13px] leading-relaxed text-white/55">
          {noSocialsAtAll
            ? "This token has no linked social accounts. Claim extraction and browser verification were skipped."
            : "This token has no linked X/Twitter account. Claim extraction and browser verification were skipped."}
        </p>

        {/* Missing socials pills — show which specific platforms are absent */}
        <div className="mt-3 flex gap-2">
          {!hasTwitter && (
            <span
              className="rounded-full border border-purple-500/35 bg-black px-3 py-1 text-[11px] font-medium
                text-purple-300"
            >
              X / Twitter
            </span>
          )}
          {!hasTelegram && (
            <span
              className="rounded-full border border-purple-500/35 bg-black px-3 py-1 text-[11px] font-medium
                text-purple-300"
            >
              Telegram
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
