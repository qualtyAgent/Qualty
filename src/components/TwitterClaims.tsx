import React from "react";
import { TwitterAnalysis } from "../api/client";

interface TwitterClaimsProps {
  twitter: TwitterAnalysis;
}

export const TwitterClaims: React.FC<TwitterClaimsProps> = ({ twitter }) => {
  const followersStr =
    twitter.followers >= 1000 ? (twitter.followers / 1000).toFixed(1) + "K" : String(twitter.followers);

  return (
    <div className="mt-3 rounded-2xl border border-white/20 bg-black p-5 shadow-lg">
      <div className="mb-2.5 flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-white">X Claims</span>
        <span className="text-brand text-[13px]">@{twitter.handle}</span>
        <span className="text-[11px] text-gray-500">{followersStr} followers</span>
      </div>

      {twitter.claims && twitter.claims.length > 0 ? (
        <ul className="flex flex-col gap-1.5">
          {twitter.claims.map((claim, i) => (
            <li key={i} className="flex gap-2 text-[13px] leading-relaxed text-gray-300">
              <span className="bg-brand mt-2 h-1 w-1 flex-shrink-0 rounded-full" />
              {claim}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-gray-500 italic">No concrete claims found</p>
      )}
    </div>
  );
};
