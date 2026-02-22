// ============================================
// VerificationPage.tsx — Landing page + live verification output
// ============================================
// Minimal black/white layout with purple accents.
// Uses the unified verification pipeline (single SSE endpoint).
//
// Layout:
//   1. SiteTopNav + hero header + VerificationForm (in a Card)
//   2. Feature cards grid
//   3. Analysis output section (error, logs, token, claims, verification)

import { Badge } from "../components/ui/badge";
import { Card, CardContent } from "../components/ui/card";
import { SiteSection } from "../components/navigation/siteSection";
import { SiteTopNav } from "../components/navigation/SiteTopNav";
import { FeatureCard } from "../features/landing/components/FeatureCard";
import { ClaimVerification } from "../features/verification/components/ClaimVerification";
import { DrainerWarning } from "../features/verification/components/DrainerWarning";
import { NoSocialsNotice } from "../features/verification/components/NoSocialsNotice";
import { VerificationForm } from "../features/verification/components/VerificationForm";
import { VerificationLogPanel } from "../features/verification/components/VerificationLogPanel";
import { TokenCard } from "../features/verification/components/TokenCard";
import { TwitterClaims } from "../features/verification/components/TwitterClaims";
import { useVerify } from "../features/verification/hooks/useVerify";

export const VerificationPage: React.FC = () => {
  const { address, setAddress, forceRescan, setForceRescan, phase, loading, error, result, logs, handleSubmit } =
    useVerify();

  // Determine whether to show the analysis output section at all.
  // True when any pipeline output exists (error, logs, token data, or verification).
  const hasOutput =
    Boolean(error) ||
    logs.length > 0 ||
    Boolean(result?.tokenResult) ||
    Boolean(result?.twitterResult) ||
    Boolean(result?.verificationResult);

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
        <SiteTopNav activeSection={SiteSection.HOME} />

        <main id="main-content" className="flex-1">
          <header className="mx-auto w-full max-w-7xl px-8 pt-44 pb-20 md:px-12 lg:px-16">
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
                  <VerificationForm
                    address={address}
                    loading={loading}
                    phase={phase}
                    forceRescan={forceRescan}
                    onForceRescanChange={setForceRescan}
                    onAddressChange={setAddress}
                    onSubmit={handleSubmit}
                  />

                  <div className="mt-4 flex justify-between px-1 text-sm tracking-tight text-white/45 uppercase">
                    <span>Security Rating: Stable</span>
                    <span>{phase === "done" && !loading ? "Verification Complete" : "Ready to Analyse"}</span>
                  </div>
                </CardContent>
              </Card>
            </div>
          </header>

          <section className="mx-auto w-full max-w-7xl px-8 pb-24 md:px-12 lg:px-16">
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
            <section id="analysis-output" className="mx-auto w-full max-w-5xl px-8 pb-24 md:px-12">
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

              {/* Error banner — shows if the pipeline failed */}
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

              {/* Unified log panel — streams SSE logs from all pipeline stages */}
              <VerificationLogPanel logs={logs} loading={loading} phase={phase} />

              {/* Token metadata card with domain classification badge */}
              {result?.tokenResult && <TokenCard token={result.tokenResult} domainCheck={result.domainCheckResult} />}

              {/* Extracted Twitter claims */}
              {result?.twitterResult && <TwitterClaims twitter={result.twitterResult} />}

              {/* No socials notice — shown when the token has no linked Twitter account */}
              {result?.tokenResult && !result?.twitterResult && phase === "done" && (
                <NoSocialsNotice
                  hasTwitter={Boolean(result.tokenResult.twitter)}
                  hasTelegram={Boolean(result.tokenResult.telegram)}
                />
              )}

              {/* Drainer warning — rendered ABOVE claim results so users see it first.
                  Only shown when the investigation wallet was confirmed drained. */}
              {result?.verificationResult?.isDrainer && result.verificationResult.drainReport && (
                <DrainerWarning drainReport={result.verificationResult.drainReport} />
              )}

              {/* Browser agent verification verdicts */}
              {result?.verificationResult && <ClaimVerification verification={result.verificationResult} />}
            </section>
          )}
        </main>

        <footer className="mt-auto border-t border-white/15 px-6 py-8">
          <div
            className="mx-auto flex w-full max-w-7xl flex-col items-center justify-between gap-4 text-sm tracking-widest
              text-white/45 uppercase md:flex-row"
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
