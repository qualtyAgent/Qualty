// ============================================
// DomainBadge.tsx — Domain quality indicator pill
// ============================================
// Shows the result of our domain quality check as a colored badge.
// This is core to LarpScan's purpose — quickly showing users whether
// a token's website is legit, on a dev platform, or suspicious.
//
// Four possible states:
// 1. Custom Domain (purple) — has a real custom domain like mytoken.com
// 2. Dev Platform (teal)   — uses a developer platform like Vercel/Netlify
// 3. Rejected (red)        — domain is a social link, aggregator, or free builder
// 4. No Website (red)      — token has no website linked at all
//
// Usage:
//   <DomainBadge tier1={tier1Result} />     → shows domain classification
//   <DomainBadge tier1={null} />            → shows "No Website" in red

import React from "react";
import { Tier1Result } from "../api/client";

interface DomainBadgeProps {
  tier1: Tier1Result | null; // null means no website linked
}

export const DomainBadge: React.FC<DomainBadgeProps> = ({ tier1 }) => {
  // --- No website linked ---
  // If tier1 is null, the token has no website at all. This is a red flag
  // (pun intended) — legitimate projects almost always have a website.
  if (!tier1) {
    return (
      <span
        className="inline-block rounded border border-red-500/20 bg-red-500/10 px-1.5 py-0.5 text-[10px] font-medium
          text-red-400"
      >
        No Website
      </span>
    );
  }

  // --- Website passed the domain check ---
  if (tier1.passed) {
    // Two subtypes: "custom" (own domain) or "developer" (Vercel, Netlify, etc.)
    const isCustom = tier1.domainType === "custom";

    // Custom domains get the brand purple — they're the strongest signal.
    // Dev platforms get teal — still okay but less impressive.
    const colorClasses = isCustom
      ? "bg-brand/10 text-brand border-brand/20"
      : "bg-teal-500/10 text-teal-400 border-teal-500/20";

    const label = isCustom ? "Custom Domain" : "Dev Platform";

    return (
      <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-medium ${colorClasses}`}>
        {label}
      </span>
    );
  }

  // --- Website was rejected ---
  // Show the rejection reason (e.g. "Social link (x.com)" or "Free builder")
  return (
    <span
      className="inline-block rounded border border-red-500/20 bg-red-500/10 px-1.5 py-0.5 text-[10px] font-medium
        text-red-400"
    >
      {tier1.reason || "Rejected"}
    </span>
  );
};
