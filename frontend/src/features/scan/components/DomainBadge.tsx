import type { FC } from "react";


import type { Tier1Result } from "../../../api/types";

interface DomainBadgeProps {
  tier1: Tier1Result | null;
}

export const DomainBadge: FC<DomainBadgeProps> = ({ tier1 }) => {
  if (!tier1) {
    return (
      <span
        className="inline-block rounded border border-purple-500/35 bg-black px-1.5 py-0.5 text-[10px] font-medium
          text-purple-300"
      >
        No Website
      </span>
    );
  }

  if (tier1.passed) {
    const isCustom = tier1.domainType === "custom";

    const colorClasses = isCustom
      ? "border-purple-500/40 bg-purple-500/10 text-purple-300"
      : "border-white/25 bg-black text-white/80";

    const label = isCustom ? "Custom Domain" : "Dev Platform";

    return (
      <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-medium ${colorClasses}`}>
        {label}
      </span>
    );
  }

  return (
    <span
      className="inline-block rounded border border-white/25 bg-black px-1.5 py-0.5 text-[10px] font-medium
        text-white/75"
    >
      {tier1.reason || "Rejected"}
    </span>
  );
};
