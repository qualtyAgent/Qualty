// ============================================
// ScanPage.tsx — Unified scan pipeline page
// ============================================
// Single page that replaces the old separate X Check and Browser Agent pages.
// User enters a contract address → Phase 1 fetches token + claims →
// Phase 2 auto-verifies claims with the browser agent → results shown.
//
// Layout:
//   1. Header text + ScanForm (address input)
//   2. Error banner (if any phase failed)
//   3. ScanLogPanel (unified logs from both phases)
//   4. TokenCard + TwitterClaims (Phase 1 results)
//   5. Skip notice (if Phase 2 was skipped)
//   6. ClaimVerification (Phase 2 results)

import React from "react";

import { ClaimVerification } from "../components/ClaimVerification";
import { NoSocialsNotice } from "../components/NoSocialsNotice";
import { TokenCard } from "../components/TokenCard";
import { TwitterClaims } from "../components/TwitterClaims";
import { ScanForm } from "../features/scan/components/ScanForm";
import { ScanLogPanel } from "../features/scan/components/ScanLogPanel";
import { useScan } from "../features/scan/hooks/useScan";

export const ScanPage: React.FC = () => {
  const { address, setAddress, phase, loading, error, checkResult, verification, skipReason, logs, handleSubmit } =
    useScan();

  return (
    <section>
      {/* Page header */}
      <div className="mb-10 text-center">
        <h2 className="mb-3 text-[32px] font-bold tracking-tight text-white">Scan a Token</h2>
        <p className="text-[15px] leading-relaxed text-gray-400">
          Paste a contract address to check if the project is real
        </p>
      </div>

      {/* Token address input form */}
      <ScanForm
        address={address}
        loading={loading}
        phase={phase}
        onAddressChange={setAddress}
        onSubmit={handleSubmit}
      />

      {/* Error banner — shows if any phase failed */}
      {error && (
        <div
          className="animate-fade-in mb-4 rounded-xl border border-red-500/20 bg-red-500/8 p-4 text-center text-sm
            text-red-400"
        >
          {error}
        </div>
      )}

      {/* Unified log panel — streams logs from both token check and browser verification */}
      <ScanLogPanel logs={logs} loading={loading} phase={phase} />

      {/* Phase 1 results: token metadata card */}
      {checkResult?.token && <TokenCard token={checkResult.token} tier1={checkResult.tier1} />}

      {/* Phase 1 results: extracted Twitter claims */}
      {/* Note: onSendToAgent is NOT passed — the button is gone in the unified flow */}
      {checkResult?.twitter && <TwitterClaims twitter={checkResult.twitter} />}

      {/* No socials notice — shown when the token has no linked Twitter account.
          Replaces the plain-text skip notice with a styled card for this specific case. */}
      {checkResult?.token && !checkResult?.twitter && phase === "done" && (
        <NoSocialsNotice
          hasTwitter={!!checkResult.token.twitter}
          hasTelegram={!!checkResult.token.telegram}
        />
      )}

      {/* Skip notice — explains why browser verification was not run (for cases other than
          "no socials", which is handled by the NoSocialsNotice component above) */}
      {skipReason && phase === "done" && checkResult?.twitter && (
        <div className="bg-surface-2 mt-3 rounded-xl border border-white/6 p-4 text-center text-[13px] text-gray-500">
          {skipReason} — browser verification skipped.
        </div>
      )}

      {/* Phase 2 results: browser agent verification verdicts */}
      {verification && <ClaimVerification verification={verification} />}
    </section>
  );
};
