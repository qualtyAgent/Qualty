import { cn } from "../../../lib/utils";

interface NoSocialsNoticeProps {
  /** Whether the token has a linked Twitter/X account. */
  hasTwitter: boolean;
  className?: string;
}

/** Inline "broken link" SVG icon — conveys "no connection" without an icon library. */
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

/**
 * "No X/Twitter account" display card.
 *
 * Shown in place of TwitterClaims when the token has no linked X/Twitter
 * account (or no social data could be resolved).
 */
export const NoSocialsNotice: React.FC<NoSocialsNoticeProps> = ({ hasTwitter, className }) => {
  const noTwitter = !hasTwitter;

  return (
    <div className={cn("mt-3 rounded-lg border border-white/12 bg-[#111111] p-4 font-mono", className)}>
      <div className="flex flex-col items-center text-center">
        {/* Icon container — subtle circular background */}
        <div
          className="mb-2.5 flex h-9 w-9 items-center justify-center rounded-full border border-purple-500/35
            bg-[#111111]"
        >
          <LinkOffIcon />
        </div>

        {/* Heading — what happened */}
        <h3 className="mb-1 text-xs font-semibold text-white">
          {noTwitter ? "No X/Twitter Account" : "Social Data Not Available"}
        </h3>

        {/* Description — why it matters and what was skipped */}
        <p className="max-w-sm text-[11px] leading-relaxed text-white/55">
          {noTwitter
            ? "This token has no linked X/Twitter account. Claim extraction and browser verification were skipped."
            : "Social data was unavailable for this token. Claim extraction and browser verification were skipped."}
        </p>

        {/* Missing socials pill — show X/Twitter absence only */}
        <div className="mt-2.5 flex gap-2" aria-hidden={!noTwitter}>
          {noTwitter && (
            <span
              className="rounded-md border border-purple-500/35 bg-[#111111] px-2.5 py-0.5 text-[10px] font-medium
                text-purple-300"
            >
              X / Twitter
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
