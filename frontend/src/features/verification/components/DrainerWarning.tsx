import React from "react";

// ============================================
// DrainerWarning.tsx — Prominent drainer alert card
// ============================================
// Displayed above claim results when the investigation wallet was
// drained during browser verification. This is the most important
// safety signal in the app — it must be impossible to miss.
//
// Design: Full-width card with bold red border and dark red-tinted
// background. Uses danger colors (red) instead of the brand purple
// to clearly communicate threat severity.


import type { DrainReport } from "../../../api/types";

// ====================================================================
// Props
// ====================================================================

interface DrainerWarningProps {
  /** The drain report containing balance data and metadata */
  drainReport: DrainReport;
}

// ====================================================================
// Helpers — lamport-to-SOL conversion
// ====================================================================
// Solana balances are stored in lamports (1 SOL = 1,000,000,000 lamports).
// We divide by 1e9 and show 6 decimal places for precision.

/** Convert a lamport integer to a human-readable SOL string (6 decimals) */
const lamportsToSol = (lamports: number): string => {
  return (lamports / 1_000_000_000).toFixed(6);
};

// ====================================================================
// DrainerWarning Component
// ====================================================================

export const DrainerWarning: React.FC<DrainerWarningProps> = ({ drainReport }) => {
  // Pre-compute SOL values from lamports for display
  const startingSol = lamportsToSol(drainReport.startingBalanceLamports);
  const endingSol = lamportsToSol(drainReport.endingBalanceLamports);
  const drainedSol = lamportsToSol(drainReport.amountDrainedLamports);

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="mb-5 rounded-xl border-2 border-red-500/50 bg-red-950/20 p-5"
    >
      {/* ====== Warning header ====== */}
      {/* Large, bold header that immediately communicates danger */}
      <div className="mb-4 flex items-center gap-3">
        {/* Pulsing red dot — draws attention like a live alert indicator */}
        <span className="relative flex h-3 w-3 shrink-0">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-75" />
          <span className="relative inline-flex h-3 w-3 rounded-full bg-red-500" />
        </span>

        <h3 className="text-lg font-bold tracking-wide text-red-300 uppercase">Drainer Detected</h3>
      </div>

      {/* ====== Balance data grid ====== */}
      {/* Three key data points in a responsive grid layout */}
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {/* Starting balance — what the wallet had before the drain */}
        <div className="rounded-lg border border-white/8 bg-black/30 p-3">
          <div className="mb-1 text-[10px] font-medium tracking-wider text-white/50 uppercase">Starting Balance</div>
          <div className="text-sm font-semibold text-white">{startingSol} SOL</div>
        </div>

        {/* Ending balance — what remained after the drain */}
        <div className="rounded-lg border border-white/8 bg-black/30 p-3">
          <div className="mb-1 text-[10px] font-medium tracking-wider text-white/50 uppercase">Ending Balance</div>
          <div className="text-sm font-semibold text-white">{endingSol} SOL</div>
        </div>

        {/* Amount drained — the key number, emphasized with red text */}
        <div className="rounded-lg border border-red-500/25 bg-red-950/30 p-3">
          <div className="mb-1 text-[10px] font-medium tracking-wider text-red-300/70 uppercase">Amount Drained</div>
          <div className="text-sm font-bold text-red-300">{drainedSol} SOL</div>
        </div>
      </div>

      {/* ====== Token drain indicator ====== */}
      {/* Only shown when SPL tokens were also drained (not just SOL) */}
      {drainReport.tokensDrained && (
        <div className="mb-3 rounded-lg border border-red-500/20 bg-red-950/15 px-3 py-2 text-[12px] text-red-300/80">
          SPL tokens were also drained from the investigation wallet.
        </div>
      )}

      {/* ====== Explanation text ====== */}
      {/* Brief context explaining what "drainer" means for the user */}
      <p className="text-[12px] leading-relaxed text-white/50">
        This site drained the investigation wallet beyond approved transaction costs. This is a confirmed drainer — all
        claims have been automatically marked as LARP.
      </p>
    </div>
  );
};
