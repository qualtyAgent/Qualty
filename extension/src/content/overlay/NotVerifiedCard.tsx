import type React from "react";

import { DASHBOARD_BASE_URL } from "../../shared/config";
import { ArrowIcon, DashedCircleIcon } from "./icons";

interface NotVerifiedCardProps {
  /** Solana mint the pill is attached to — always known, used for the footer link. */
  address: string;
  /** Token symbol if we have it (e.g. when the API returned data with status `not_verified`).
   *  Omit for the API-returned-404 case where we only know the mint. */
  symbol?: string;
}

const CARD_SHELL_CLASSES =
  "w-[360px] overflow-hidden rounded-2xl bg-[color:var(--color-surface-1)] text-white " +
  "shadow-[0_24px_60px_-20px_rgba(0,0,0,0.7),0_2px_8px_rgba(0,0,0,0.4),inset_0_1px_0_rgba(255,255,255,0.04)] " +
  "ring-1 ring-white/[0.06]";

const SECTION_HEADER_CLASSES = "text-[10.5px] font-semibold tracking-[0.22em] text-white/45 uppercase";

const DIVIDER_CLASSES = "h-px bg-white/[0.06]";

/**
 * Shown when the Qualty backend has no scan for this token yet.
 *
 * Two sources trigger this: the public API returns 404 (token never seen), or
 * it returns a payload with `fullScanResult.status === "not_verified"` (token
 * known but scan is pending). The layout mirrors `ScanCard` so the user sees
 * the same scaffolding and lands on the verify CTA.
 */
export const NotVerifiedCard: React.FC<NotVerifiedCardProps> = ({ address, symbol }) => {
  const verifyHref = `${DASHBOARD_BASE_URL}/${encodeURIComponent(address)}`;
  // When we don't have a symbol, show a shortened mint so the header isn't empty.
  const fallbackName = `${address.slice(0, 4)}…${address.slice(-4)}`;
  const displayName = symbol ?? fallbackName;

  return (
    <div className={CARD_SHELL_CLASSES}>
      <div className="flex items-baseline gap-2 px-5 pt-5 pb-4">
        <h2 className="text-[22px] leading-none font-bold tracking-[-0.02em] text-white">{displayName}</h2>
        {symbol && <span className="text-[13px] font-medium text-white/45">(${symbol})</span>}
      </div>

      <div className={DIVIDER_CLASSES} />

      <div className="space-y-3 px-5 py-5">
        <h3 className={SECTION_HEADER_CLASSES}>Verification status</h3>
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 flex-1 text-[14.5px] leading-[1.35] font-semibold text-white">
            This project has not been verified yet.
          </p>
          <div className="flex-shrink-0">
            <span
              className="inline-flex min-w-[104px] items-center justify-center gap-1.5 rounded-md border border-dashed
                border-white/25 bg-white/[0.02] px-2 py-[5px] text-[10.5px] font-semibold tracking-[0.08em]
                whitespace-nowrap text-white/55"
            >
              <DashedCircleIcon className="h-[11px] w-[11px]" />
              NOT VERIFIED
            </span>
          </div>
        </div>
        <p className="text-[13px] leading-[1.5] text-white/50">
          Verification results will appear once Qualty analyzes the project's claims and functionality.
        </p>
      </div>

      <div className={DIVIDER_CLASSES} />

      <a
        href={verifyHref}
        target="_blank"
        rel="noreferrer noopener"
        className="group flex items-center justify-between gap-2 px-5 py-3.5 text-[13.5px] font-medium text-white/80
          transition-colors hover:bg-white/[0.02] hover:text-white"
      >
        Verify this project on Qualty
        <ArrowIcon className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
      </a>
    </div>
  );
};
