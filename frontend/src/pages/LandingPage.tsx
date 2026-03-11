import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";

import { AudienceSelector } from "../features/landing/components/AudienceSelector";
import { CtaBanner } from "../features/landing/components/CtaBanner";
import { HowItWorks } from "../features/landing/components/HowItWorks";
import { ProblemsSolved } from "../features/landing/components/ProblemsSolved";

const SCROLL_CUE_HIDE_OFFSET = 24;

/**
 * Product landing page with a split hero:
 * value proposition on the left + audience selector CTA on the right.
 */
export const LandingPage: React.FC = () => {
  const [isScrollCueVisible, setIsScrollCueVisible] = useState(true);

  useEffect(() => {
    const handleScroll = (): void => {
      const nextVisible = window.scrollY <= SCROLL_CUE_HIDE_OFFSET;
      setIsScrollCueVisible((prev) => (prev === nextVisible ? prev : nextVisible));
    };

    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });

    return () => {
      window.removeEventListener("scroll", handleScroll);
    };
  }, []);

  const handleScrollCueClick = (): void => {
    const target = document.getElementById("how-it-works");
    if (!target) return;

    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ behavior: prefersReducedMotion ? "auto" : "smooth", block: "start" });
  };

  return (
    <section className="bg-surface-0 relative min-h-screen overflow-x-clip text-white">
      {/* Blurred purple spotlight */}
      <div
        className="bg-brand/8 pointer-events-none absolute top-0 left-1/2 h-[400px] w-[800px] -translate-x-1/2
          rounded-full blur-[120px]"
      />

      <a
        href="#main-content"
        className="sr-only rounded-md border border-white/20 bg-[#111111] px-3 py-2 text-xs text-white focus:not-sr-only
          focus:absolute focus:top-3 focus:left-3 focus:z-50"
      >
        Skip to main content
      </a>

      <div className="relative z-10 flex min-h-screen flex-col">
        <main id="main-content" className="flex-1">
          <header
            className="relative mx-auto flex min-h-[calc(100vh-5rem)] w-full max-w-7xl items-center px-4 pt-28 pb-16
              sm:px-6 md:px-8 md:pt-32 md:pb-20 lg:pt-36 lg:pb-24"
          >
            <div className="grid w-full items-center gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.95fr)] lg:gap-12">
              <div>
                <div
                  className="mb-10 inline-flex items-center gap-2 rounded-md border border-white/12 bg-[#111111]/55
                    px-3.5 py-1.5"
                >
                  <span className="bg-brand h-1.5 w-1.5 rounded-full" />
                  <span className="site-body-font text-[10px] tracking-[0.2em] text-white/58 uppercase">LIVE BETA</span>
                </div>

                <h1
                  className="site-display-font max-w-2xl text-[clamp(1.75rem,4.6vw,3.6rem)] leading-[1.08] font-semibold
                    tracking-[-0.02em] text-balance text-white"
                >
                  The Web3 Native
                  <span
                    className="text-brand mt-2 block text-[0.9em] tracking-[-0.02em] whitespace-normal
                      sm:whitespace-nowrap"
                  >
                    Verification Agent.
                  </span>
                </h1>

                <p className="site-body-font mt-7 max-w-xl text-base leading-relaxed text-white/68 md:text-lg">
                  Qualty turns public claims into testable objectives, runs real product checks, and returns
                  evidence-backed verification reports.
                </p>
              </div>

              <div className="mt-10 lg:mt-0">
                <AudienceSelector />
              </div>
            </div>

            <button
              type="button"
              onClick={handleScrollCueClick}
              className={`site-body-font absolute bottom-8 left-1/2 z-20 flex -translate-x-1/2 flex-col items-center
                gap-1 text-[11px] tracking-[0.22em] text-white/60 uppercase transition-all duration-200 ${
                isScrollCueVisible ? "opacity-100" : "pointer-events-none translate-y-2 opacity-0" }`}
              aria-label="Scroll down"
            >
              <span>Scroll</span>
              <ChevronDown className="h-5 w-5 motion-safe:animate-bounce" />
            </button>
          </header>

          <div id="how-it-works" className="scroll-mt-24">
            <HowItWorks />
          </div>

          <ProblemsSolved />

          <CtaBanner />
        </main>
      </div>
    </section>
  );
};
