import React from "react";

interface ChainBadgeProps {
  chain: string;
}

export const ChainBadge: React.FC<ChainBadgeProps> = ({ chain }) => {
  const isSolana = chain !== "base";

  const colorClasses = isSolana
    ? "bg-purple-500/10 text-purple-400 border-purple-500/20"
    : "bg-blue-500/10 text-blue-400 border-blue-500/20";

  return (
    <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-medium ${colorClasses}`}>
      {isSolana ? "Solana" : "Base"}
    </span>
  );
};
