import { useNavigate } from "@tanstack/react-router";

import { Card, CardContent } from "../components/ui/card";
import { FeatureCard } from "../features/landing/components/FeatureCard";
import { VerificationForm } from "../features/verification/components/VerificationForm";

/**
 * Landing page — product intro + verification form.
 *
 * On submit, navigates to `/verifications/:address` where the full
 * verification lifecycle runs. No inline results on this page.
 */
export const HomePage: React.FC = () => {
  const navigate = useNavigate();

  /** Navigate to the verify page when the user submits the form. */
  const handleVerify = (address: string, force: boolean): void => {
    const trimmed = address.trim();
    if (!trimmed) return;

    // Pass force as router state — ephemeral data that doesn't appear in the URL,
    // so refreshing the page won't accidentally re-trigger verification.
    // Uses the updater form to merge with existing history state (avoids TS excess-property errors).
    void navigate({
      to: "/verifications/$address",
      params: { address: trimmed },
      state: (prev) => ({ ...prev, force }),
    });
  };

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
                  {/* Form navigates to /verify/:address on submit — no loading state needed here */}
                  <VerificationForm phase="idle" loading={false} onVerify={handleVerify} />

                  <div className="mt-4 flex justify-between px-1 text-sm tracking-tight text-white/45 uppercase">
                    <span>Security Rating: Stable</span>
                    <span>Ready to Verify</span>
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
