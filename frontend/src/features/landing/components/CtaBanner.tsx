import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";

import { Button } from "../../../components/ui/button";

/** Bottom CTA banner that drives users from the landing page to the dashboard. */
export const CtaBanner: React.FC = () => {
  return (
    <section className="mx-auto mt-12 w-full max-w-7xl px-8 pb-20 md:mt-16 md:px-12 md:pb-24 lg:px-16 lg:mt-20">
      <div
        className="rounded-2xl border border-white/15
          bg-[#111111]/35
          px-7 py-10 shadow-[0_24px_64px_rgba(0,0,0,0.54)] backdrop-blur-sm md:px-12 md:py-12 lg:px-14"
      >
        <div
          className="flex flex-col items-center gap-6 text-center lg:flex-row lg:items-center lg:justify-between
            lg:text-left"
        >
          <div>
            <h2 className="site-display-font text-2xl leading-tight tracking-tight text-white md:text-3xl">
              Ready to verify a token?
            </h2>
            <p className="site-body-font mt-3 max-w-lg text-sm leading-7 text-white/62 md:text-base">
              Paste a Solana contract address and get an evidence-backed verification report in minutes.
            </p>
          </div>

          <Button
            asChild
            className="site-display-font h-12 cursor-pointer rounded-md border border-white/20 bg-[#111111] px-8
              text-[11px] font-semibold tracking-[0.12em] text-white uppercase transition-colors duration-200
              hover:bg-white/12 hover:text-white focus-visible:ring-2 focus-visible:ring-white/40
              focus-visible:ring-offset-2 focus-visible:ring-offset-black"
          >
            <Link to="/dashboard">
              Start Verification
              <ArrowRight className="ml-2 h-4 w-4" />
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
};
