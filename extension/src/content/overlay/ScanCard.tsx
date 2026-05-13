import type React from "react";

import { DASHBOARD_BASE_URL } from "../../shared/config";
import type { TokenScanResponse } from "../../shared/types";
import {
  CARD_DIVIDER_CLASSES as DIVIDER_CLASSES,
  CARD_SECTION_HEADER_CLASSES as SECTION_HEADER_CLASSES,
  CARD_SHELL_CLASSES,
  CARD_SHELL_STYLE,
} from "./card-shell";
import { ArrowIcon, CheckIcon, CrossIcon } from "./icons";
import { StatusBadge } from "./StatusBadge";
import { type StatusBadgeVariant, verdictLabel, verdictVariant } from "./verdictMapping";

interface ScanCardProps {
  data: TokenScanResponse;
}

const VERDICT_ICON: Record<StatusBadgeVariant, React.ReactNode> = {
  verified: <CheckIcon className="h-[11px] w-[11px]" />,
  larp: <CrossIcon className="h-[11px] w-[11px]" />,
  broken: <CrossIcon className="h-[11px] w-[11px]" />,
  muted: null,
  pending: null,
};

const ClaimRow: React.FC<{ label: string; status: StatusBadgeVariant; pillText: string }> = ({
  label,
  status,
  pillText,
}) => (
  <div className="flex items-center justify-between gap-3 py-2.5">
    <p className="min-w-0 flex-1 text-[13.5px] leading-[1.4] text-white/90">{label}</p>
    <div className="flex-shrink-0">
      <StatusBadge variant={status}>
        <span className="inline-flex items-center gap-1">
          {VERDICT_ICON[status]}
          {pillText}
        </span>
      </StatusBadge>
    </div>
  </div>
);

const YES_NO_CLASSES = "inline-flex items-center gap-1.5 text-[13px] font-semibold";

const YesNoRow: React.FC<{ label: string; value: boolean | null }> = ({ label, value }) => {
  let indicator: React.ReactNode;
  if (value === null) {
    indicator = <span className="text-[13px] font-medium text-white/40">N/A</span>;
  } else if (value) {
    indicator = (
      <span className={`${YES_NO_CLASSES} text-[color:var(--color-verified-fg)]`}>
        <CheckIcon className="h-3.5 w-3.5" />
        Yes
      </span>
    );
  } else {
    indicator = (
      <span className={`${YES_NO_CLASSES} text-[color:var(--color-larp-fg)]`}>
        <CrossIcon className="h-3.5 w-3.5" />
        No
      </span>
    );
  }
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <p className="text-[13.5px] text-white/70">{label}</p>
      {indicator}
    </div>
  );
};

const FullScanSection: React.FC<{ data: TokenScanResponse["fullScanResult"] }> = ({ data }) => {
  const emptyState = (message: string): React.ReactElement => (
    <div className="space-y-3">
      <h3 className={SECTION_HEADER_CLASSES}>Verification summary</h3>
      <p className="text-[13.5px] leading-[1.45] text-white/55">{message}</p>
    </div>
  );

  if (data.status === "no_twitter") return emptyState("No X/Twitter account linked — nothing to verify.");
  if (data.status === "no_claims") return emptyState("No verifiable claims found on the project's X account.");
  // Backend signals an active outage (e.g. an upstream we depend on is down).
  // Show a generic message - the same copy the qualty.io scan page renders.
  if (data.status === "service_error") {
    return emptyState(
      "Qualty is experiencing issues. Our developers have been notified. Please try again in a few minutes.",
    );
  }
  if (data.claims.length === 0) return null;

  return (
    <div className="space-y-3">
      <h3 className={SECTION_HEADER_CLASSES}>Verification summary</h3>
      <div className="divide-y divide-white/[0.04]">
        {data.claims.slice(0, 4).map((c, i) => (
          <ClaimRow key={i} label={c.claim} status={verdictVariant(c.status)} pillText={verdictLabel(c.status)} />
        ))}
      </div>
    </div>
  );
};

const QuickCheckSection: React.FC<{ data: TokenScanResponse["quickScanResult"] }> = ({ data }) => (
  <div className="space-y-3">
    <h3 className={SECTION_HEADER_CLASSES}>Quick checks</h3>
    <div>
      <YesNoRow label="CA found on website" value={data.caMatch} />
      <YesNoRow label="X account matches website" value={data.socialsMatch} />
    </div>
  </div>
);

export const ScanCard: React.FC<ScanCardProps> = ({ data }) => {
  const dashboardHref = `${DASHBOARD_BASE_URL}/${encodeURIComponent(data.address)}`;

  return (
    <div className={CARD_SHELL_CLASSES} style={CARD_SHELL_STYLE}>
      <div className="flex items-baseline gap-2 px-5 pt-5 pb-4">
        <h2 className="text-[22px] leading-none font-bold tracking-[-0.02em] text-white">{data.symbol}</h2>
        <span className="text-[13px] font-medium text-white/45">(${data.symbol})</span>
      </div>

      <div className={DIVIDER_CLASSES} />

      <div className="space-y-6 px-5 py-5">
        <FullScanSection data={data.fullScanResult} />
        <QuickCheckSection data={data.quickScanResult} />
      </div>

      <div className={DIVIDER_CLASSES} />

      <a
        href={dashboardHref}
        target="_blank"
        rel="noreferrer noopener"
        className="group flex items-center justify-between gap-2 px-5 py-3.5 text-[13.5px] font-medium text-white/80
          transition-colors hover:bg-white/[0.02] hover:text-white"
      >
        See full verification
        <ArrowIcon className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
      </a>
    </div>
  );
};
