import type { DomainCheckResult } from "../../../api/types";

interface DomainBadgeProps {
  /** Domain check output — `null` when the token has no linked website. */
  domainCheck: DomainCheckResult | null;
}

/** Inline badge showing domain classification: "No Website", "Dev Platform", or rejection reason. */
export const DomainBadge: React.FC<DomainBadgeProps> = ({ domainCheck }) => {
  if (!domainCheck) {
    return (
      <span
        className="inline-block rounded border border-purple-500/35 bg-[#111111] px-1.5 py-0.5 font-mono text-[10px]
          font-medium text-purple-300"
      >
        No Website
      </span>
    );
  }

  if (domainCheck.passed) {
    // Custom domain is considered normal in dashboard UX, so hide the badge.
    if (domainCheck.domainType === "custom") return null;

    return (
      <span
        className="inline-block rounded border border-white/25 bg-[#111111] px-1.5 py-0.5 font-mono text-[10px]
          font-medium text-white/80"
      >
        Dev Platform
      </span>
    );
  }

  return (
    <span
      className="inline-block rounded border border-white/25 bg-[#111111] px-1.5 py-0.5 font-mono text-[10px]
        font-medium text-white/75"
    >
      {domainCheck.reason || "Rejected"}
    </span>
  );
};
