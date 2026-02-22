import type { FC } from "react";


import type { Tier1Result } from "../api/types";

interface DomainBadgeProps {
  tier1: Tier1Result | null;
}

export const DomainBadge: FC<DomainBadgeProps> = ({ tier1 }) => {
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

  if (tier1.passed) {
    const isCustom = tier1.domainType === "custom";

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

  return (
    <span
      className="inline-block rounded border border-red-500/20 bg-red-500/10 px-1.5 py-0.5 text-[10px] font-medium
        text-red-400"
    >
      {tier1.reason || "Rejected"}
    </span>
  );
};
