import { useState } from "react";

import type { ExtractedClaim, CostBreakdown, TwitterAnalysis } from "../../../api/types";
import { Button } from "../../../components/ui/button";

interface TwitterClaimsProps {
  twitter: TwitterAnalysis;
}

/** Renders a list of structured claims with their pass conditions. */
const ClaimList: React.FC<{ claims: ExtractedClaim[] }> = ({ claims }) => {
  if (!claims || claims.length === 0) {
    return <p className="text-[13px] text-gray-500 italic">No concrete claims found</p>;
  }

  return (
    <ul className="flex flex-col gap-3">
      {claims.map((c, i) => (
        <li key={i} className="flex flex-col gap-1">
          {/* Claim text */}
          <div className="flex items-start gap-2 text-[13px] leading-relaxed text-gray-300">
            <span className="bg-brand mt-1.75 h-1.5 w-1.5 shrink-0 rounded-full" />
            <span className="flex-1">{c.claim}</span>
          </div>
          {/* Pass condition — always visible */}
          <p className="bg-surface-3/40 ml-3.5 rounded-lg px-3 py-2 text-[11px] leading-relaxed text-gray-500 italic">
            <span className="font-medium text-gray-400 not-italic">Pass condition: </span>
            {c.passCondition}
          </p>
        </li>
      ))}
    </ul>
  );
};

/** Format a dollar amount for display (2 decimals for >= $1, 4 for smaller). */
const formatCost = (amount: number): string => {
  if (amount >= 1) return `$${amount.toFixed(2)}`;
  return `$${amount.toFixed(4)}`;
};

/** Small inline cost breakdown (SocialData + LLM) shown below the header. */
const CostLine: React.FC<{ cost: CostBreakdown }> = ({ cost }) => (
  <div className="text-[11px] text-gray-500">
    <span className="font-medium text-gray-400">{formatCost(cost.total)}</span>
    <span className="mx-1.5 text-gray-600">—</span>
    <span>SocialData {formatCost(cost.socialData)}</span>
    <span className="mx-1 text-gray-600">·</span>
    <span>LLM {formatCost(cost.llm)}</span>
  </div>
);

/**
 * Extracted Twitter/X claims card.
 *
 * Shows the profile handle, follower count, cost breakdown, extracted
 * claims with pass conditions, and a collapsible section of the tweets
 * that were sent to the LLM for analysis.
 */
export const TwitterClaims: React.FC<TwitterClaimsProps> = ({ twitter }) => {
  const [showTweets, setShowTweets] = useState(false);

  // Format follower count as "12.3K" or raw number if under 1000
  const { followers } = twitter.profile;
  const followersStr = followers ? (followers >= 1000 ? (followers / 1000).toFixed(1) + "K" : String(followers)) : null;

  // Check if we have any tweets to show
  const hasTweets = twitter.tweetsUsed && twitter.tweetsUsed.length > 0;
  const tweetCount = twitter.tweetsUsed?.length || 0;

  return (
    <div className="bg-surface-2 mt-3 rounded-2xl border border-white/8 p-5">
      {/* Header: section title + handle + follower count */}
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-white">X Claims</span>
        <span className="text-brand text-[13px]">@{twitter.profile.handle}</span>
        {followersStr && <span className="text-[11px] text-gray-500">{followersStr} followers</span>}
      </div>

      {/* Cost breakdown */}
      {twitter.cost && (
        <div className="mb-4">
          <CostLine cost={twitter.cost} />
        </div>
      )}

      <ClaimList claims={twitter.claims} />

      {/* Collapsible section showing the actual tweets sent to the LLM */}
      {hasTweets && (
        <div className="mt-4 border-t border-white/6 pt-3">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => setShowTweets(!showTweets)}
            className="cursor-pointer rounded-md px-2 py-1 text-[11px] text-white/45 hover:bg-white/4
              hover:text-gray-300"
          >
            {showTweets ? "Hide tweets" : `Show tweets sent to LLM (${tweetCount})`}
          </Button>

          {showTweets && (
            <div className="custom-scrollbar mt-2 flex max-h-100 flex-col gap-1.5 overflow-y-auto">
              {/* Numbered list of top-ranked tweets */}
              {twitter.tweetsUsed?.map((tweet, i) => (
                <div key={i} className="bg-surface-3/30 rounded-lg px-3 py-2">
                  <span className="mb-1 block text-[10px] text-gray-600">{i + 1}</span>
                  <p className="font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-gray-400">{tweet}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
