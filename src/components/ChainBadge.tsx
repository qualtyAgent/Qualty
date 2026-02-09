// ============================================
// ChainBadge.tsx — Blockchain chain indicator pill
// ============================================
// A small colored badge showing which blockchain a token is on.
// Solana tokens get a purple badge, Base tokens get a blue badge.
// These colors match each chain's official brand colors.
//
// Usage: <ChainBadge chain="solana" /> → purple "Solana" pill
//        <ChainBadge chain="base" />   → blue "Base" pill
//
// The badge uses a subtle translucent background + matching text color +
// a faint border, following the stream-dot-fun badge pattern.

import React from "react";

// Define the component's props (inputs) as a TypeScript interface.
// This tells TypeScript exactly what data ChainBadge expects.
interface ChainBadgeProps {
  chain: string; // "solana" or "base"
}

export const ChainBadge: React.FC<ChainBadgeProps> = ({ chain }) => {
  // Determine the display label and Tailwind classes based on the chain.
  // Solana uses purple (#9945FF) and Base uses blue (#0052FF) — their official colors.
  //
  // The color pattern is:
  //   bg-{color}/10   → 10% opacity background (very faint tint)
  //   text-{color}    → Full-color text
  //   border-{color}/20 → 20% opacity border (subtle outline)
  const isSolana = chain !== "base";

  // Pick class names based on chain — Solana = purple, Base = blue
  const colorClasses = isSolana
    ? "bg-purple-500/10 text-purple-400 border-purple-500/20"
    : "bg-blue-500/10 text-blue-400 border-blue-500/20";

  return (
    <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-medium ${colorClasses}`}>
      {/* Show "Solana" or "Base" as the badge text */}
      {isSolana ? "Solana" : "Base"}
    </span>
  );
};
