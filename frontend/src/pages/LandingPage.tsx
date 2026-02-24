import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";

import { SiteTopNav } from "../components/navigation/SiteTopNav";
import { CtaBanner } from "../features/landing/components/CtaBanner";
import { HowItWorks } from "../features/landing/components/HowItWorks";
import { LandingAddressInput } from "../features/landing/components/LandingAddressInput";

const SCROLL_CUE_HIDE_OFFSET = 24;

/**
 * Product landing page with a split hero:
 * value proposition on the left + terminal-style intent input on the right.
 */
export const LandingPage: React.FC = () => {
  const [isScrollCueVisible, setIsScrollCueVisible] = useState(true);

  useEffect(() => {
    const handleScroll = (): void => {
      setIsScrollCueVisible(window.scrollY <= SCROLL_CUE_HIDE_OFFSET);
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
    <section className="relative min-h-screen [overflow-x:clip] bg-surface-0 text-white">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0">
        <div className="absolute inset-0 bg-surface-0" />
        <div
          className="absolute inset-0 bg-no-repeat"
          style={{
            backgroundImage: "url('/images/landing-bg.png')",
            backgroundSize: "100% auto",
            backgroundPosition: "top center",
          }}
        />
      </div>

      <a
        href="#main-content"
        className="sr-only rounded-md border border-white/20 bg-black px-3 py-2 text-xs text-white focus:not-sr-only
          focus:absolute focus:top-3 focus:left-3 focus:z-50"
      >
        Skip to main content
      </a>

      <div className="relative z-10 flex min-h-screen flex-col">
        <SiteTopNav />

        <main id="main-content" className="flex-1">
          <header
            className="relative mx-auto flex min-h-[calc(100vh-5rem)] w-full max-w-7xl items-center px-6 pt-28
              pb-16 md:px-10 md:pt-32 md:pb-20 lg:px-16 lg:pt-36 lg:pb-24"
          >
            <div className="grid w-full items-center gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.95fr)] lg:gap-12">
              <div>
                <div
                  className="mb-10 inline-flex items-center gap-3 rounded-lg border border-white/10 bg-white/[0.03]
                    px-5 py-2"
                >
                  <span className="bg-brand h-2 w-2 rounded-full" />
                  <span className="site-body-font text-xs tracking-[0.24em] text-white/55 uppercase">
                    LIVE BETA
                  </span>
                </div>

                <h1
                  className="site-header-font max-w-3xl text-balance text-4xl leading-[0.95] font-semibold
                    tracking-[-0.03em] text-white md:text-6xl lg:text-7xl"
                >
                  The Web3 Native
                  <span className="mt-2 block text-[#c7bbff]">Browser Agent.</span>
                </h1>

                <p className="site-body-font mt-7 max-w-xl text-base leading-relaxed text-white/68 md:text-lg">
                  Seamless utility verification and qualty assurance automation
                </p>
              </div>

              <div id="dashboard" className="mt-3 lg:mt-0">
                <LandingAddressInput />
              </div>
            </div>

            <button
              type="button"
              onClick={handleScrollCueClick}
              className={`site-body-font absolute bottom-8 left-1/2 z-20 flex -translate-x-1/2 flex-col items-center
                gap-1 text-[11px] tracking-[0.22em] text-white/60 uppercase transition-all duration-200
                ${isScrollCueVisible ? "opacity-100" : "pointer-events-none translate-y-2 opacity-0"}`}
              aria-label="Scroll down"
            >
              <span>Scroll</span>
              <ChevronDown className="h-5 w-5 motion-safe:animate-bounce" />
            </button>
          </header>

          <div id="how-it-works" className="scroll-mt-24">
            <HowItWorks />
          </div>

          <CtaBanner />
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
