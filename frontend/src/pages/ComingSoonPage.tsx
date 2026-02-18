import React from "react";

import { BackgroundGrid } from "../components/coming-soon/BackgroundGrid";
import { Button } from "../components/ui/button";

export const ComingSoonPage: React.FC = () => {
  const [isLoaded, setIsLoaded] = React.useState(false);

  React.useEffect(() => {
    const timer = window.setTimeout(() => setIsLoaded(true), 100);
    return () => window.clearTimeout(timer);
  }, []);

  React.useEffect(() => {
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
    <section className="relative flex h-screen w-full flex-col items-center justify-center overflow-hidden bg-black">
      <BackgroundGrid />

      <div
        className="pointer-events-none absolute top-1/2 left-1/2 z-0 h-full w-full -translate-x-1/2 -translate-y-1/2
          bg-[radial-gradient(circle,_rgba(88,28,135,0.15)_0%,_rgba(0,0,0,0)_70%)]"
      />

      <main
        className={[
          "relative z-10 flex transform flex-col items-center gap-8 md:gap-10",
          "transition-opacity transition-transform duration-1000",
          "motion-reduce:translate-y-0 motion-reduce:opacity-100 motion-reduce:transition-none",
          isLoaded ? "translate-y-0 opacity-100" : "translate-y-8 opacity-0",
        ].join(" ")}
      >
        <div>
          <img
            src="/images/logo.png"
            alt="Qualty logo"
            width={64}
            height={64}
            className="h-14 w-14 object-contain drop-shadow-[0_0_15px_rgba(168,85,247,0.3)] md:h-16 md:w-16"
            loading="eager"
          />
        </div>

        <div className="flex flex-col items-center gap-4 px-6 text-center md:gap-5">
          <div className="space-y-2">
            <p
              className="animate-pulse text-[10px] font-medium tracking-[0.5em] text-purple-500 uppercase opacity-80
                md:text-xs"
            >
              System Initialization
            </p>
            <h1
              className="coming-soon-display-font text-4xl text-balance text-white
                drop-shadow-[0_0_8px_rgba(255,255,255,0.2)] md:text-7xl"
            >
              Coming Soon
            </h1>
          </div>

          <p
            className="mx-auto max-w-xs text-base leading-7 font-light tracking-wide text-pretty text-zinc-300/80
              md:max-w-md md:text-base"
          >
            Testable workflows instead of blind claims. Building autonomous verification for crypto teams.
          </p>
          <Button
            asChild
            variant="outline"
            className="mt-1 h-11 cursor-pointer [touch-action:manipulation] border-purple-500/40 bg-black/40 px-6
              text-white hover:bg-purple-500/20 hover:text-white"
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
      </main>

      <div className="pointer-events-none absolute top-12 left-12 h-2 w-2 border-t border-l border-zinc-800" />
      <div className="pointer-events-none absolute right-12 bottom-12 h-2 w-2 border-r border-b border-zinc-800" />
    </section>
  );
};
