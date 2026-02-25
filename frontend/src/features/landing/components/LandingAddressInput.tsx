import { useState, type SubmitEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";

import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";

const MAC_DOT_CLASS = "h-3.5 w-3.5 rounded-full";

/**
 * Landing page CA input that redirects to `/dashboard` instead of running the pipeline.
 */
export const LandingAddressInput: React.FC = () => {
  const [address, setAddress] = useState("");
  const navigate = useNavigate();

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const trimmed = address.trim();
    if (!trimmed) return;

    // Navigate to the dashboard address page where the full verification lifecycle runs
    void navigate({
      to: "/dashboard/$address",
      params: { address: trimmed },
      search: { force: false },
      resetScroll: true,
    });
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="w-full rounded-2xl border border-white/12 bg-[#111111]/86 px-5 pt-3 pb-5
        shadow-[0_24px_72px_rgba(0,0,0,0.58)]
        backdrop-blur-sm md:px-7 md:pt-3.5 md:pb-7 lg:px-8 lg:pt-4 lg:pb-8"
    >
      <div className="mb-6 flex items-start justify-between border-b border-white/10 pb-3.5 md:mb-7">
        <div className="flex items-center gap-2 pt-0.5">
          <span className={`${MAC_DOT_CLASS} bg-[#4a4a4a]`} />
          <span className={`${MAC_DOT_CLASS} bg-[#363636]`} />
          <span className={`${MAC_DOT_CLASS} bg-[#2e2e2e]`} />
        </div>
        <span className="site-body-font pt-[1px] text-[11px] tracking-[0.2em] text-white/45">qualty_agent</span>
      </div>

      <div className="space-y-3.5 md:space-y-4">
        <label
          htmlFor="intent-input"
          className="site-body-font block text-xs tracking-[0.2em] text-white/60 uppercase md:text-sm"
        >
          Enter token CA
        </label>

        <Input
          id="intent-input"
          type="text"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          placeholder="3Esdk...3pump"
          autoComplete="off"
          spellCheck={false}
          inputMode="text"
          enterKeyHint="search"
          aria-describedby="intent-input-hint"
          required
          className="h-14 rounded-lg border-white/15 bg-[#111111] px-4 font-mono text-[15px] text-white shadow-none
            placeholder:text-white/40 focus:border-white/40 focus-visible:ring-white/30 md:px-5 md:text-base"
        />
        <p id="intent-input-hint" className="site-body-font px-0.5 text-[11px] leading-relaxed text-white/48">
          Enter a valid Solana contract address to start autonomous verification.
        </p>

        <Button
          type="submit"
          disabled={address.trim().length === 0}
          className="site-subheader-font h-14 w-full cursor-pointer rounded-lg border border-white bg-white text-base
            font-semibold tracking-[0.02em] text-black transition duration-200 hover:bg-white/90
            focus-visible:ring-white/55 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Run Verification
          <ArrowRight className="h-5 w-5" />
        </Button>
      </div>
    </form>
  );
};
