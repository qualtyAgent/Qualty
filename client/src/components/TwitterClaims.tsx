// ============================================
// TwitterClaims.tsx — X/Twitter claims section
// ============================================
// Displays the claims extracted from a token's X/Twitter account.
// This data comes from our backend's AI analysis — Claude Haiku reads
// the project's tweets and extracts what they claim to do/build.
//
// Shows:
//   - "X Claims" header with the @handle (brand-colored) and follower count
//   - A bullet list of claims (with brand-colored bullets)
//   - Or "No concrete claims found" if the AI didn't find anything specific
//
// Uses the same card styling as TokenCard for visual consistency.

import type { TwitterAnalysis } from "../api/client";

interface TwitterClaimsProps {
  twitter: TwitterAnalysis;
}

export function TwitterClaims({ twitter }: TwitterClaimsProps) {
  // Format follower count with K suffix for readability.
  // Example: 1500 → "1.5K", 800 → "800"
  const followersStr =
    twitter.followers >= 1000
      ? (twitter.followers / 1000).toFixed(1) + "K"
      : String(twitter.followers);

  return (
    // Same card styling as TokenCard — rounded corners, white border, black bg
    <div className="mt-3 rounded-2xl border border-white/20 bg-black p-5 shadow-lg">

      {/* === Header row === */}
      {/* "X Claims" title + handle + follower count, wrapping on small screens */}
      <div className="mb-2.5 flex flex-wrap items-center gap-2">
        {/* Section title */}
        <span className="text-sm font-semibold text-white">X Claims</span>
        {/* Twitter handle in brand color — stands out as the account identifier */}
        <span className="text-[13px] text-brand">@{twitter.handle}</span>
        {/* Follower count in muted text — secondary info */}
        <span className="text-[11px] text-gray-500">{followersStr} followers</span>
      </div>

      {/* === Claims list === */}
      {twitter.claims && twitter.claims.length > 0 ? (
        // Render each claim as a bullet point with a brand-colored bullet.
        // The bullet is created with a ::before pseudo-element effect using
        // a flex layout with a colored dot span instead (more React-friendly
        // than CSS pseudo-elements).
        <ul className="flex flex-col gap-1.5">
          {twitter.claims.map((claim, i) => (
            <li key={i} className="flex gap-2 text-[13px] leading-relaxed text-gray-300">
              {/* Purple bullet dot — created as a small colored circle.
                  mt-2 aligns it vertically with the first line of text.
                  flex-shrink-0 prevents it from being squished by long text. */}
              <span className="mt-2 h-1 w-1 flex-shrink-0 rounded-full bg-brand" />
              {claim}
            </li>
          ))}
        </ul>
      ) : (
        // No claims found — show an italic message in muted text
        <p className="text-[13px] italic text-gray-500">
          No concrete claims found
        </p>
      )}
    </div>
  );
}
