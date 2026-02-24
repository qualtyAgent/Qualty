import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";

import { Button } from "../../../components/ui/button";

/** Bottom CTA banner that drives users from the landing page to the dashboard. */
export const CtaBanner: React.FC = () => {
  return (
    <section className="mx-auto mt-12 w-full max-w-7xl px-8 pb-20 md:mt-16 md:px-12 md:pb-24 lg:px-16 lg:mt-20">
      <div
        className="flex flex-col items-center gap-6 rounded-xl border border-white/15 bg-black/35 px-7 py-12
          text-center md:px-14 md:py-14"
      >
        <h2 className="coming-soon-display-font text-2xl leading-tight tracking-tight text-white md:text-3xl">
          Ready to verify a token?
        </h2>
        <p className="site-body-font max-w-lg text-sm leading-7 text-white/58 md:text-base">
          Paste a Solana contract address and get an evidence-backed verification report in minutes.
        </p>
        <Button
          asChild
          className="landing-space-font h-12 cursor-pointer rounded-md border border-white/20 bg-black px-8
            text-[11px] font-semibold tracking-[0.12em] text-white uppercase hover:bg-white/10 hover:text-white"
        >
          <Link to="/dashboard">
            Start Verification
            <ArrowRight className="ml-2 h-4 w-4" />
          </Link>
        </Button>
      </div>
    </section>
  );
};
