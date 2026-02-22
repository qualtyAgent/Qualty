import type { FC, FormEvent } from "react";

// ============================================
// ScanForm.tsx — Landing-style token CA input form
// ============================================
// Main CTA for the product landing page. Keeps the existing scan flow
// contract by passing the form submit event back to useScan.


import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";

import type { ScanPhase } from "../hooks/useScan";

interface ScanFormProps {
  address: string;
  loading: boolean;
  phase: ScanPhase;
  onAddressChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
}

const TOKEN_ADDRESS_FIELD_ID = "token-contract-address";

const BUTTON_LABELS: Record<ScanPhase, string> = {
  idle: "Analyse",
  tokenCheck: "Analysing",
  browserVerify: "Verifying",
  done: "Analyse",
};

export const ScanForm: FC<ScanFormProps> = ({ address, loading, phase, onAddressChange, onSubmit }) => {
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4 md:flex-row">
      <div className="relative flex-1">
        <label htmlFor={TOKEN_ADDRESS_FIELD_ID} className="sr-only">
          Token contract address
        </label>
        <Input
          id={TOKEN_ADDRESS_FIELD_ID}
          name={TOKEN_ADDRESS_FIELD_ID}
          type="text"
          value={address}
          onChange={(event) => onAddressChange(event.target.value)}
          placeholder="Enter token CA (e.g. 0x... or 7n...)"
          autoComplete="off"
          spellCheck={false}
          inputMode="text"
          enterKeyHint="search"
          required
          className="h-14 w-full rounded-lg border border-white/20 bg-black px-6 font-mono text-sm text-white
            shadow-none placeholder:text-white/45 focus:border-purple-500 focus:outline-none focus-visible:ring-0
            focus-visible:ring-transparent"
        />
      </div>

      <Button
        type="submit"
        disabled={loading || address.trim().length === 0}
        className="landing-space-font h-14 min-w-40 cursor-pointer rounded-lg border border-purple-500 bg-black px-10
          text-sm font-bold tracking-[0.18em] text-purple-300 uppercase hover:bg-purple-500 hover:text-white
          disabled:cursor-not-allowed disabled:border-white/25 disabled:bg-black disabled:text-white/45"
      >
        {BUTTON_LABELS[phase]}
      </Button>
    </form>
  );
};
