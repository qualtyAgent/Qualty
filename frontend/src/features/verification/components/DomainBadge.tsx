import type { DomainCheckResult } from "../../../api/types";

interface DomainBadgeProps {
  /** Domain check output — `null` when the token has no linked website. */
  domainCheck: DomainCheckResult | null;
}

/** Inline badge showing domain classification: "No Website", "Custom Domain", "Dev Platform", or rejection reason. */
export const DomainBadge: React.FC<DomainBadgeProps> = ({ domainCheck }) => {
  if (!domainCheck) {
    return (
      <span
        className="inline-block rounded border border-purple-500/35 bg-black px-1.5 py-0.5 text-[10px] font-medium
          text-purple-300"
      >
        No Website
      </span>
    );
  }

  if (domainCheck.passed) {
    const isCustom = domainCheck.domainType === "custom";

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
      {domainCheck.reason || "Rejected"}
    </span>
  );
};
