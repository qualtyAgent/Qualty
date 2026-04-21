import type React from "react";

import { DASHBOARD_BASE_URL } from "../../shared/config";
import type { TokenScanResponse } from "../../shared/types";
import { StatusBadge } from "./StatusBadge";
import { verdictLabel, verdictVariant } from "./verdictMapping";

/**
 * Hover card content matching the mockup:
 *
 * ┌───────────────────────────────────┐
 * │ QUALTY VERIFICATION               │  ← tiny purple uppercase label
 * │                                   │
 * │ QUALTY         ($QUALTY)          │  ← token name + symbol
 * │                                   │
 * │ VERIFICATION SUMMARY              │  ← section header
 * │ claim 1                 [VERIFIED]│
 * │ claim 2                 [VERIFIED]│
 * │ claim 3                 [VERIFIED]│
 * │                                   │
 * │ QUICK CHECKS                      │
 * │ CA found on website           [YES]│
 * │ X account matches website     [YES]│
 * │                                   │
 * │ See full verification >           │  ← footer link
 * └───────────────────────────────────┘
 */

interface ScanCardProps {
  data: TokenScanResponse;
}

const SectionHeader: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h3 className="text-[11px] font-semibold tracking-[0.14em] text-white/40 uppercase">{children}</h3>
);

const ClaimRow: React.FC<{ label: string; status: ReturnType<typeof verdictVariant>; pillText: string }> = ({
  label,
  status,
  pillText,
}) => (
  <div className="flex items-start justify-between gap-4 py-2">
    <p className="max-w-[220px] text-sm leading-snug text-white/88">{label}</p>
    <StatusBadge variant={status}>{pillText}</StatusBadge>
  </div>
);

const YesNoRow: React.FC<{ label: string; value: boolean | null }> = ({ label, value }) => {
  const pill =
    value === null
      ? { variant: "muted" as const, text: "N/A" }
      : value
        ? { variant: "verified" as const, text: "YES" }
        : { variant: "larp" as const, text: "NO" };
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <p className="text-sm text-white/88">{label}</p>
      <StatusBadge variant={pill.variant}>{pill.text}</StatusBadge>
    </div>
  );
};

const FullScanSection: React.FC<{ data: TokenScanResponse["fullScanResult"] }> = ({ data }) => {
  if (data.status === "no_twitter") {
    return (
      <div className="space-y-1.5">
        <SectionHeader>Verification summary</SectionHeader>
        <p className="py-2 text-sm text-white/60">No X/Twitter account linked — nothing to verify.</p>
      </div>
    );
  }
  if (data.status === "no_claims") {
    return (
      <div className="space-y-1.5">
        <SectionHeader>Verification summary</SectionHeader>
        <p className="py-2 text-sm text-white/60">No verifiable claims found on the project's X account.</p>
      </div>
    );
  }
  if (data.status === "not_verified") {
    return (
      <div className="space-y-1.5">
        <SectionHeader>Verification summary</SectionHeader>
        <p className="py-2 text-sm text-white/60">This token hasn't been scanned yet.</p>
      </div>
    );
  }
  if (data.claims.length === 0) return null;

  return (
    <div className="space-y-1.5">
      <SectionHeader>Verification summary</SectionHeader>
      <div className="divide-y divide-white/5">
        {data.claims.slice(0, 4).map((c, i) => (
          <ClaimRow key={i} label={c.claim} status={verdictVariant(c.status)} pillText={verdictLabel(c.status)} />
        ))}
      </div>
    </div>
  );
};

const QuickCheckSection: React.FC<{ data: TokenScanResponse["quickScanResult"] }> = ({ data }) => (
  <div className="space-y-1.5">
    <SectionHeader>Quick checks</SectionHeader>
    <div className="divide-y divide-white/5">
      <YesNoRow label="CA found on website" value={data.caMatch} />
      <YesNoRow label="X account matches website" value={data.socialsMatch} />
    </div>
  </div>
);

export const ScanCard: React.FC<ScanCardProps> = ({ data }) => {
  const dashboardHref = `${DASHBOARD_BASE_URL}/${encodeURIComponent(data.address)}`;

  return (
    <div
      className="w-[360px] rounded-xl border border-white/10 bg-[color:var(--color-surface-1)] p-5 text-white
        shadow-2xl"
    >
      <p className="text-[11px] font-semibold tracking-[0.16em] text-[color:var(--color-brand)] uppercase">
        Qualty verification
      </p>

      <div className="mt-3 flex items-baseline gap-2">
        <h2 className="text-2xl leading-none font-bold tracking-tight text-white uppercase">{data.symbol}</h2>
        <span className="text-sm text-white/55">(${data.symbol})</span>
      </div>

      <div className="mt-6 space-y-6">
        <FullScanSection data={data.fullScanResult} />
        <QuickCheckSection data={data.quickScanResult} />
      </div>

      <a
        href={dashboardHref}
        target="_blank"
        rel="noreferrer noopener"
        className="mt-6 inline-flex items-center gap-1 text-sm font-medium text-white/80 transition-colors
          hover:text-white"
      >
        See full verification &gt;
      </a>
    </div>
  );
};
