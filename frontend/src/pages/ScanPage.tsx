import React from "react";

// ============================================
// ScanPage.tsx — Landing page + live scan output
// ============================================
// Minimal black/white layout with purple accents.
// Preserves the existing scan pipeline and route structure.


import { Badge } from "../components/ui/badge";
import { Card, CardContent } from "../components/ui/card";
import { SiteTopNav } from "../components/navigation/SiteTopNav";
import { FeatureCard } from "../features/landing/components/FeatureCard";
import { ClaimVerification } from "../features/scan/components/ClaimVerification";
import { DrainerWarning } from "../features/scan/components/DrainerWarning";
import { NoSocialsNotice } from "../features/scan/components/NoSocialsNotice";
import { ScanForm } from "../features/scan/components/ScanForm";
import { ScanLogPanel } from "../features/scan/components/ScanLogPanel";
import { TokenCard } from "../features/scan/components/TokenCard";
import { TwitterClaims } from "../features/scan/components/TwitterClaims";
import { useScan } from "../features/scan/hooks/useScan";

export const ScanPage: React.FC = () => {
  const { address, setAddress, phase, loading, error, checkResult, verification, skipReason, logs, handleSubmit } =
    useScan();

  const hasOutput =
    Boolean(error) ||
    logs.length > 0 ||
    Boolean(checkResult?.token) ||
    Boolean(checkResult?.twitter) ||
    Boolean(skipReason) ||
    Boolean(verification);

  return (
    <section className="min-h-screen overflow-x-hidden bg-black text-white">
      <a
        href="#main-content"
        className="sr-only rounded-md border border-purple-500 bg-black px-3 py-2 text-xs text-white focus:not-sr-only
          focus:absolute focus:top-3 focus:left-3 focus:z-50"
      >
        Skip to main content
      </a>

      <div className="flex min-h-screen flex-col">
        <SiteTopNav activeSection="scan" ctaLabel="Analyse" ctaHref="#analyse" />

        <main id="main-content" className="flex-1">
          <header className="mx-auto w-full max-w-7xl px-6 pt-44 pb-20">
            <div className="grid items-center gap-12 lg:grid-cols-2">
              <div className="text-center lg:text-left">
                <div className="mb-8 inline-flex rounded-full border border-purple-500/50 bg-black px-3 py-1">
                  <span className="text-[10px] font-medium tracking-[0.3em] text-purple-300 uppercase">
                    Qualty Network
                  </span>
                </div>

                <h1
                  className="coming-soon-display-font mb-6 text-4xl leading-tight tracking-tight text-white md:text-6xl"
                >
                  Verify Token
                  <span className="mt-0.5 block text-purple-300">Utility</span>
                </h1>

                <p className="max-w-xl text-base leading-7 font-light tracking-wide text-white/75">
                  Enter a Solana contract address, extract social claims, and verify each claim against the project
                  website.
                </p>
              </div>

              <Card id="analyse" className="border-white/20 bg-black">
                <CardContent className="p-5">
                  <ScanForm
                    address={address}
                    loading={loading}
                    phase={phase}
                    onAddressChange={setAddress}
                    onSubmit={handleSubmit}
                  />

                  <div className="mt-4 flex justify-between px-1 text-[10px] tracking-tight text-white/45 uppercase">
                    <span>Security Rating: Stable</span>
                    <span>{phase === "done" && !loading ? "Scan Complete" : "Ready to Analyse"}</span>
                  </div>
                </CardContent>
              </Card>
            </div>
          </header>

          <section className="mx-auto w-full max-w-7xl px-6 pb-24">
            <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
              <FeatureCard
                title="Contract Audit"
                description="Deep analysis of source patterns to identify likely malicious behavior."
                index={1}
              />
              <FeatureCard
                title="Liquidity Scan"
                description="Live checks on pool depth, market cap context, and liquidity quality indicators."
                index={2}
              />
              <FeatureCard
                title="Claim Verification"
                description="Cross-check social claims against the actual website so you can separate facts from LARP."
                index={3}
              />
            </div>
          </section>

          {hasOutput && (
            <section id="analysis-output" className="mx-auto w-full max-w-5xl px-6 pb-24">
              <div className="mb-4 flex items-center gap-2">
                <h2 className="landing-space-font text-sm tracking-[0.2em] text-white/75 uppercase">Analysis Output</h2>
                {phase === "done" && !loading && (
                  <Badge
                    variant="neutral"
                    className="border-purple-500/40 bg-purple-500/10 text-[10px] text-purple-300"
                  >
                    Complete
                  </Badge>
                )}
              </div>

              {error && (
                <div
                  role="alert"
                  aria-live="assertive"
                  className="mb-4 rounded-xl border border-purple-500/40 bg-purple-500/10 p-4 text-center text-sm
                    text-purple-200"
                >
                  {error}
                </div>
              )}

              <ScanLogPanel logs={logs} loading={loading} phase={phase} />

              {checkResult?.token && <TokenCard token={checkResult.token} tier1={checkResult.tier1} />}

              {checkResult?.twitter && <TwitterClaims twitter={checkResult.twitter} />}

              {checkResult?.token && !checkResult?.twitter && phase === "done" && (
                <NoSocialsNotice
                  hasTwitter={Boolean(checkResult.token.twitter)}
                  hasTelegram={Boolean(checkResult.token.telegram)}
                />
              )}

              {skipReason && phase === "done" && checkResult?.twitter && (
                <div
                  className="mt-3 rounded-xl border border-purple-500/30 bg-black p-4 text-center text-[13px]
                    text-white/65"
                >
                  {skipReason} - browser verification skipped.
                </div>
              )}

              {/* Drainer warning — rendered ABOVE claim results so users see it first.
                  Only shown when the investigation wallet was confirmed drained. */}
              {verification?.isDrainer && verification.drainReport && (
                <DrainerWarning drainReport={verification.drainReport} />
              )}

              {verification && <ClaimVerification verification={verification} />}
            </section>
          )}
        </main>

        <footer className="mt-auto border-t border-white/15 px-6 py-10">
          <div
            className="mx-auto flex w-full max-w-7xl flex-col items-center justify-between gap-4 text-[10px]
              tracking-widest text-white/45 uppercase md:flex-row"
          >
            <span>&copy; 2026 Qualty. All rights reserved.</span>
            <div className="flex items-center gap-8">
              <a href="#" className="hover:text-purple-300">
                Privacy
              </a>
              <a href="#" className="hover:text-purple-300">
                Terms
              </a>
            </div>
          </div>
        </footer>
      </div>
    </section>
  );
};
