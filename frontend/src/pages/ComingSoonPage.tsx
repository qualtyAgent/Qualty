import { useEffect } from "react";

import { Button } from "../components/ui/button";

/** Pre-launch landing page with logo, tagline, and CTA buttons (Docs + Follow on X). */
export const ComingSoonPage: React.FC = () => {
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;

    html.classList.add("coming-soon-no-scroll");
    body.classList.add("coming-soon-no-scroll");

    return () => {
      html.classList.remove("coming-soon-no-scroll");
      body.classList.remove("coming-soon-no-scroll");
    };
  }, []);

  return (
    <section
      className="relative flex h-screen w-full flex-col items-center justify-center overflow-hidden bg-[#050505]"
    >
      <main className="relative z-10 flex flex-col items-center gap-8 px-6 text-center md:gap-10">
        <div>
          <img
            src="/images/logo.png"
            alt="Qualty logo"
            width={64}
            height={64}
            className="h-14 w-14 object-contain md:h-16 md:w-16"
            loading="eager"
          />
        </div>

        <div className="flex flex-col items-center gap-4 md:gap-5">
          <div className="space-y-2">
            <p className="text-[10px] font-medium tracking-[0.5em] text-purple-400 uppercase md:text-xs">
              System Initialization
            </p>
            <h1 className="site-display-font text-4xl text-balance text-white md:text-7xl">Coming Soon</h1>
          </div>

          <p className="mx-auto max-w-xs text-base leading-7 font-light tracking-wide text-zinc-300/80 md:max-w-md">
            Testable workflows instead of blind claims. Building autonomous verification for crypto teams.
          </p>
          <div className="mt-1 flex items-center gap-3">
            <Button
              asChild
              variant="outline"
              className="h-11 cursor-pointer touch-manipulation border-purple-500 bg-[#111111] px-6 text-white
                hover:bg-purple-500 hover:text-white"
            >
              <a href="/docs">Docs</a>
            </Button>
            <Button
              asChild
              variant="outline"
              className="h-11 cursor-pointer touch-manipulation border-purple-500 bg-[#111111] px-6 text-white
                hover:bg-purple-500 hover:text-white"
            >
              <a
                href="https://x.com/qualty_agent"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Follow Qualty on X"
              >
                Follow on X
              </a>
            </Button>
          </div>
        </div>
      </main>

      <div className="pointer-events-none absolute top-12 left-12 h-2 w-2 border-t border-l border-zinc-800" />
      <div className="pointer-events-none absolute right-12 bottom-12 h-2 w-2 border-r border-b border-zinc-800" />
    </section>
  );
};
