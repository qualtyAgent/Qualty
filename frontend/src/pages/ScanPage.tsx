// ============================================
// ScanPage.tsx — Unified verification pipeline page
// ============================================
// Single page where the user enters a token contract address and the backend
// runs the full verification pipeline (metadata → claims → browser verification).
// Results render once the SSE stream completes — all stage outputs are in one response.
//
// Layout:
//   1. Header text + ScanForm (address input)
//   2. Error banner (if the pipeline failed)
//   3. ScanLogPanel (streaming SSE logs)
//   4. TokenCard + DomainBadge (token metadata + domain classification)
//   5. TwitterClaims (extracted claims from X/Twitter)
//   6. NoSocialsNotice (when token has no linked socials)
//   7. ClaimVerification (browser agent verdicts)

import { ClaimVerification } from "../components/ClaimVerification";
import { NoSocialsNotice } from "../components/NoSocialsNotice";
import { TokenCard } from "../components/TokenCard";
import { TwitterClaims } from "../components/TwitterClaims";
import { ScanForm } from "../features/scan/components/ScanForm";
import { ScanLogPanel } from "../features/scan/components/ScanLogPanel";
import { useVerify } from "../features/scan/hooks/useVerify";

export const ScanPage: React.FC = () => {
  const { address, setAddress, forceRescan, setForceRescan, phase, loading, error, result, logs, handleSubmit } =
    useVerify();

  return (
    <section>
      {/* Page header */}
      <div className="mb-10 text-center">
        <h2 className="mb-3 text-[32px] font-bold tracking-tight text-white">Verify a Token</h2>
        <p className="text-[15px] leading-relaxed text-gray-400">
          Paste a contract address to check if the project is real
        </p>
      </div>

      {/* Token address input form */}
      <ScanForm
        address={address}
        loading={loading}
        phase={phase}
        forceRescan={forceRescan}
        onForceRescanChange={setForceRescan}
        onAddressChange={setAddress}
        onSubmit={handleSubmit}
      />

      {/* Error banner — shows if the pipeline failed */}
      {error && (
        <div
          className="animate-fade-in mb-4 rounded-xl border border-red-500/20 bg-red-500/8 p-4 text-center text-sm
            text-red-400"
        >
          {error}
        </div>
      )}

      {/* Unified log panel — streams SSE logs from all pipeline stages */}
      <ScanLogPanel logs={logs} loading={loading} phase={phase} />

      {/* Token metadata card with domain classification badge */}
      {result?.tokenResult && <TokenCard token={result.tokenResult} domainCheck={result.domainCheckResult} />}

      {/* Extracted Twitter claims */}
      {result?.twitterResult && <TwitterClaims twitter={result.twitterResult} />}

      {/* No socials notice — shown when the token has no linked Twitter account */}
      {result?.tokenResult && !result?.twitterResult && phase === "done" && (
        <NoSocialsNotice hasTwitter={!!result.tokenResult.twitter} hasTelegram={!!result.tokenResult.telegram} />
      )}

      {/* Browser agent verification verdicts */}
      {result?.verificationResult && <ClaimVerification verification={result.verificationResult} />}
    </section>
  );
};
