import { useEffect, useRef } from "react";
import { useSearch } from "@tanstack/react-router";

import { Alert, AlertDescription } from "../components/ui/alert";
import { Badge } from "../components/ui/badge";
import { Card, CardContent } from "../components/ui/card";
import { Separator } from "../components/ui/separator";
import { SiteTopNav } from "../components/navigation/SiteTopNav";
import { ClaimVerification } from "../features/verification/components/ClaimVerification";
import { DrainerWarning } from "../features/verification/components/DrainerWarning";
import { NoSocialsNotice } from "../features/verification/components/NoSocialsNotice";
import { VerificationForm } from "../features/verification/components/VerificationForm";
import { VerificationLogPanel } from "../features/verification/components/VerificationLogPanel";
import { TokenCard } from "../features/verification/components/TokenCard";
import { TwitterClaims } from "../features/verification/components/TwitterClaims";
import { useVerify } from "../features/verification/hooks/useVerify";

/**
 * Verification dashboard at `/dashboard`.
 *
 * Reads optional `address` and `force` search params from the URL
 * (set by the landing page redirect). When an address is present,
 * auto-starts the verification pipeline on mount so the user sees
 * results immediately without an extra click.
 */
export const DashboardPage: React.FC = () => {
  const { address: initialAddress, force: initialForce } = useSearch({ from: "/dashboard" });
  const { verify, phase, loading, result, error, logs } = useVerify();

  // Auto-start verification exactly once when arriving with an address param.
  // useRef guard prevents re-triggering on subsequent renders.
  const hasAutoStarted = useRef(false);

  useEffect(() => {
    if (initialAddress && !hasAutoStarted.current) {
      hasAutoStarted.current = true;
      verify(initialAddress, initialForce ?? false);
    }
  }, [initialAddress, initialForce, verify]);

  const hasOutput =
    Boolean(error) ||
    logs.length > 0 ||
    Boolean(result?.tokenResult) ||
    Boolean(result?.twitterResult) ||
    Boolean(result?.verificationResult);

  return (
    <section className="min-h-screen overflow-x-hidden bg-black text-white">
      <a
        href="#dashboard-content"
        className="sr-only rounded-md border border-purple-500 bg-black px-3 py-2 text-xs text-white focus:not-sr-only
          focus:absolute focus:top-3 focus:left-3 focus:z-50"
      >
        Skip to dashboard
      </a>

      <div className="flex min-h-screen flex-col">
        <SiteTopNav />

        <main id="dashboard-content" className="flex-1">
          <header className="mx-auto w-full max-w-5xl px-8 pt-32 pb-8 md:px-12">
            <h1 className="coming-soon-display-font mb-2 text-3xl leading-tight tracking-tight text-white md:text-4xl">
              Token Verification
            </h1>
            <p className="max-w-xl text-sm leading-6 font-light tracking-wide text-white/55">
              Enter a Solana contract address to extract and verify social claims.
            </p>
          </header>

          <section className="mx-auto w-full max-w-5xl px-8 pb-8 md:px-12">
            <Card className="border-white/20 bg-black">
              <CardContent className="p-5">
                <VerificationForm
                  phase={phase}
                  loading={loading}
                  onVerify={verify}
                  initialAddress={initialAddress ?? ""}
                />

                <div className="mt-4 flex justify-between px-1 text-sm tracking-tight text-white/45 uppercase">
                  <span>Security Rating: Stable</span>
                  <span>{phase === "done" && !loading ? "Verification Complete" : "Ready to Verify"}</span>
                </div>
              </CardContent>
            </Card>
          </section>

          {/* Analysis output — only rendered when pipeline has produced output */}
          {hasOutput && (
            <section id="analysis-output" className="mx-auto w-full max-w-5xl px-8 pb-24 md:px-12">
              <Separator className="mb-8 bg-white/10" />

              <div className="mb-4 flex items-center gap-2">
                <h2 className="landing-space-font text-sm tracking-[0.2em] text-white/75 uppercase">Analysis Output</h2>
                {phase === "done" && !loading && (
                  <Badge variant="neutral" className="border-purple-500/40 bg-purple-500/10 text-[10px] text-purple-300">
                    Complete
                  </Badge>
                )}
              </div>

              {error && (
                <Alert className="mb-4 border-purple-500/40 bg-purple-500/10">
                  <AlertDescription className="text-center text-sm text-purple-200">{error}</AlertDescription>
                </Alert>
              )}

              <VerificationLogPanel logs={logs} loading={loading} phase={phase} />

              {result?.tokenResult && <TokenCard token={result.tokenResult} domainCheck={result.domainCheckResult} />}

              {result?.twitterResult && <TwitterClaims twitter={result.twitterResult} />}

              {/* No socials notice — shown when the token has no linked Twitter account */}
              {result?.tokenResult && !result?.twitterResult && phase === "done" && (
                <NoSocialsNotice
                  hasTwitter={Boolean(result.tokenResult.twitter)}
                  hasTelegram={Boolean(result.tokenResult.telegram)}
                />
              )}

              {/* Drainer warning — rendered ABOVE claim results so users see it first */}
              {result?.verificationResult?.isDrainer && result.verificationResult.drainReport && (
                <DrainerWarning drainReport={result.verificationResult.drainReport} />
              )}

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
