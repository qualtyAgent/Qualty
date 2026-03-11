import type { ExtractedClaim, TwitterAnalysis } from "../../../api/types";
import { cn } from "../../../lib/utils";

interface TwitterClaimsProps {
  /** LLM analysis result containing profile, extracted claims, and tweets used. */
  twitter: TwitterAnalysis;
  className?: string;
}

/** Single claim tile showing the claim number and text. */
const ClaimTile: React.FC<{ claim: ExtractedClaim; index: number }> = ({ claim, index }) => {
  return (
    <article className="flex h-full flex-col px-0.5">
      <p className="mb-1 font-mono text-[11px] font-normal text-purple-300">{String(index + 1).padStart(2, "0")}</p>
      <div className="flex flex-1 items-start rounded-md border border-white/12 bg-[#111111] px-3 py-2.5">
        <p className="text-[11px] leading-snug font-normal text-white/88 uppercase">{claim.claim}</p>
      </div>
    </article>
  );
};

/** Extracted claims panel displayed as numbered cards. */
export const TwitterClaims: React.FC<TwitterClaimsProps> = ({ twitter, className }) => {
  const claims = twitter.claims;

  return (
    <section className={cn("rounded-lg border border-white/12 bg-[#111111] p-4 font-mono", className)}>
      <div className="mb-3 flex items-center gap-2.5">
        <span className="h-2.5 w-2.5 rounded-full bg-purple-400" />
        <h3 className="text-[11px] tracking-[0.14em] text-white/64 uppercase">1. Extracted Claims</h3>
      </div>
      <div className="mb-3 border-t border-white/10" />

      {claims.length === 0 ? (
        <div className="rounded-md border border-white/12 bg-[#111111] p-3">
          <p className="text-sm text-white/52">No concrete claims found for @{twitter.profile.handle}.</p>
        </div>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {claims.map((claim, index) => (
            <ClaimTile key={`${claim.claim}-${index}`} claim={claim} index={index} />
          ))}
        </div>
      )}
    </section>
  );
};
