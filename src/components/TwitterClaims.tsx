import React, { useState } from "react";
import { TwitterAnalysis, ExtractedClaim, CostBreakdown } from "../api/client";

interface TwitterClaimsProps {
  twitter: TwitterAnalysis;
}

// Renders a list of structured claims. Each claim shows the feature name,
// mention count, expandable verify instruction, and optional sub-feature details.
const ClaimList: React.FC<{ claims: ExtractedClaim[] }> = ({ claims }) => {
  // Track which claim's verify instruction is expanded (null = all collapsed)
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);

  if (!claims || claims.length === 0) {
    return <p className="text-[13px] text-gray-500 italic">No concrete claims found</p>;
  }

  return (
    <ul className="flex flex-col gap-2">
      {claims.map((c, i) => (
        <li key={i} className="flex flex-col gap-0.5">
          {/* Claim header row: bullet + claim text + mention count */}
          <div className="flex items-start gap-2 text-[13px] leading-relaxed text-gray-300">
            <span className="bg-brand mt-[7px] h-1.5 w-1.5 flex-shrink-0 rounded-full" />
            <span className="flex-1">
              {c.claim}
              {/* Mention count badge */}
              {c.mentions > 0 ? (
                <span className="ml-1.5 rounded bg-white/[0.05] px-1.5 py-0.5 text-[10px] text-gray-500">
                  x{c.mentions}
                </span>
              ) : null}
            </span>
            {/* Toggle to show/hide the verification test instruction */}
            <button
              onClick={() => setExpandedIdx(expandedIdx === i ? null : i)}
              className="cursor-pointer rounded px-1.5 py-0.5 text-[10px] text-gray-600 transition-colors
                hover:bg-white/[0.05] hover:text-gray-400"
            >
              {expandedIdx === i ? "hide" : "test"}
            </button>
          </div>
          {/* Sub-features / details listed under the parent claim */}
          {c.details && c.details.length > 0 && (
            <ul className="ml-5 flex flex-col gap-0.5">
              {c.details.map((d, j) => (
                <li key={j} className="flex items-start gap-1.5 text-[11px] leading-relaxed text-gray-500">
                  <span className="mt-[7px] h-0.5 w-0.5 flex-shrink-0 rounded-full bg-gray-600" />
                  {d}
                </li>
              ))}
            </ul>
          )}
          {/* Expanded verification instruction */}
          {expandedIdx === i && (
            <p
              className="bg-surface-3/40 mt-1 ml-3.5 rounded-lg px-3 py-2 text-[11px] leading-relaxed text-gray-500
                italic"
            >
              {c.verify}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
};

// Format a dollar amount for display.
const formatCost = (amount: number): string => {
  if (amount >= 1) return `$${amount.toFixed(2)}`;
  return `$${amount.toFixed(4)}`;
};

// Small inline cost breakdown shown below the header.
const CostLine: React.FC<{ cost: CostBreakdown }> = ({ cost }) => (
  <div className="text-[11px] text-gray-500">
    <span className="font-medium text-gray-400">{formatCost(cost.total)}</span>
    <span className="mx-1.5 text-gray-600">—</span>
    <span>SocialData {formatCost(cost.socialData)}</span>
    <span className="mx-1 text-gray-600">·</span>
    <span>Sonnet {formatCost(cost.sonnet)}</span>
  </div>
);

export const TwitterClaims: React.FC<TwitterClaimsProps> = ({ twitter }) => {
  const [showTweets, setShowTweets] = useState(false);

  // Format follower count as "12.3K" or raw number if under 1000
  const followersStr =
    twitter.followers >= 1000 ? (twitter.followers / 1000).toFixed(1) + "K" : String(twitter.followers);

  // Check if we have any tweets to show
  const hasTweets = (twitter.tweetsUsed && twitter.tweetsUsed.length > 0) || twitter.pinnedTweet;
  const tweetCount = (twitter.tweetsUsed?.length || 0) + (twitter.pinnedTweet ? 1 : 0);

  return (
    <div className="bg-surface-2 mt-3 rounded-2xl border border-white/[0.08] p-5">
      {/* Header: section title + handle + follower count */}
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-white">X Claims</span>
        <span className="text-brand text-[13px]">@{twitter.handle}</span>
        <span className="text-[11px] text-gray-500">{followersStr} followers</span>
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
        <div className="mt-4 border-t border-white/[0.06] pt-3">
          <button
            onClick={() => setShowTweets(!showTweets)}
            className="cursor-pointer rounded-md px-2 py-1 text-[11px] text-gray-500 transition-colors
              hover:bg-white/[0.04] hover:text-gray-300"
          >
            {showTweets ? "Hide tweets" : `Show tweets sent to LLM (${tweetCount})`}
          </button>

          {showTweets && (
            <div className="custom-scrollbar mt-2 flex max-h-[400px] flex-col gap-1.5 overflow-y-auto">
              {/* Pinned tweet with highlighted label */}
              {twitter.pinnedTweet && (
                <div className="bg-surface-3/50 rounded-lg px-3 py-2">
                  <span className="mb-1 block text-[10px] font-semibold text-amber-400/80">Pinned</span>
                  <p className="font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-gray-400">
                    {twitter.pinnedTweet}
                  </p>
                </div>
              )}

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
