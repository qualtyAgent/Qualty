import React from "react";


import type { ClaimInstruction, CostBreakdown, TwitterAnalysis } from "../../../api/types";
import { Button } from "../../../components/ui/button";

interface TwitterClaimsProps {
  twitter: TwitterAnalysis;
  // Optional: when provided, shows a "Send to Browser Agent" button that
  // passes the structured claims (with pass conditions) to the browser verification UI.
  onSendToAgent?: (claims: ClaimInstruction[], website: string) => void;
  // The token's website URL — needed to pre-fill the browser agent test form.
  website?: string;
}

// Renders a list of structured claims. Each claim shows the feature name
// and an expandable pass condition.
const ClaimList: React.FC<{ claims: ClaimInstruction[] }> = ({ claims }) => {
  // Track which claim's pass condition is expanded (null = all collapsed)
  const [expandedIdx, setExpandedIdx] = React.useState<number | null>(null);

  if (!claims || claims.length === 0) {
    return <p className="text-[13px] text-gray-500 italic">No concrete claims found</p>;
  }

  return (
    <ul className="flex flex-col gap-2">
      {claims.map((c, i) => (
        <li key={i} className="flex flex-col gap-0.5">
          {/* Claim header row: bullet + claim text */}
          <div className="flex items-start gap-2 text-[13px] leading-relaxed text-gray-300">
            <span className="bg-brand mt-1.75 h-1.5 w-1.5 shrink-0 rounded-full" />
            <span className="flex-1">{c.claim}</span>
            {/* Toggle to show/hide the verification test instruction */}
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => setExpandedIdx(expandedIdx === i ? null : i)}
              className="cursor-pointer rounded px-1.5 py-0.5 text-[10px] text-white/45 hover:bg-white/5
                hover:text-gray-400"
            >
              {expandedIdx === i ? "hide" : "test"}
            </Button>
          </div>
          {/* Expanded pass condition */}
          {expandedIdx === i && (
            <p
              className="bg-surface-3/40 mt-1 ml-3.5 rounded-lg px-3 py-2 text-[11px] leading-relaxed text-gray-500
                italic"
            >
              {c.passCondition}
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
    <span>LLM {formatCost(cost.llm)}</span>
  </div>
);

export const TwitterClaims: React.FC<TwitterClaimsProps> = ({ twitter, onSendToAgent, website }) => {
  const [showTweets, setShowTweets] = React.useState(false);
  // Track which copy button was recently clicked (for visual feedback)
  const [copied, setCopied] = React.useState<"json" | "text" | false>(false);

  // Format follower count as "12.3K" or raw number if under 1000
  const followersStr =
    twitter.followers >= 1000 ? (twitter.followers / 1000).toFixed(1) + "K" : String(twitter.followers);

  // Check if we have any tweets to show
  const hasTweets = twitter.tweetsUsed && twitter.tweetsUsed.length > 0;
  const tweetCount = twitter.tweetsUsed?.length || 0;

  return (
    <div className="bg-surface-2 mt-3 rounded-2xl border border-white/8 p-5">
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

      {/* Action buttons: copy claims (plain text or JSON) + send to browser agent test UI */}
      {twitter.claims.length > 0 && (
        <div className="mt-3 flex gap-2">
          {/* Copy claims as plain text — one per line, paste-friendly for the test textarea */}
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => {
              const lines = twitter.claims.map((c) => c.passCondition);
              navigator.clipboard.writeText(lines.join("\n"));
              setCopied("text");
              setTimeout(() => setCopied(false), 2000);
            }}
            className="bg-surface-2 rounded-lg border border-white/8 px-3 py-1.5 text-[11px] text-gray-500
              hover:bg-white/6 hover:text-gray-300"
          >
            {copied === "text" ? "Copied!" : "Copy Claims"}
          </Button>

          {/* Copy the claims as JSON — formatted for the browser verification endpoint */}
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => {
              navigator.clipboard.writeText(JSON.stringify(twitter.claims, null, 2));
              setCopied("json");
              setTimeout(() => setCopied(false), 2000);
            }}
            className="bg-surface-2 rounded-lg border border-white/8 px-3 py-1.5 text-[11px] text-gray-500
              hover:bg-white/6 hover:text-gray-300"
          >
            {copied === "json" ? "Copied!" : "Copy JSON"}
          </Button>

          {/* Send claims + website URL to the browser agent test UI */}
          {onSendToAgent && website && (
            <Button
              type="button"
              size="xs"
              onClick={() => {
                onSendToAgent(twitter.claims, website);
              }}
              className="bg-brand rounded-lg border border-purple-400 px-3 py-1.5 text-[11px] font-medium text-white
                hover:bg-purple-600"
            >
              Send to Browser Agent
            </Button>
          )}
        </div>
      )}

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
