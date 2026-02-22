// ============================================
// VerificationForm.tsx — Landing-style token CA input form
// ============================================
// Main CTA for the product landing page. Uses shadcn Input/Button
// for consistent styling. Passes the form submit event back to useVerify.

import type { SubmitEventHandler } from "react";

import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { Checkbox } from "../../../components/ui/checkbox";

import type { VerificationPhase } from "../hooks/useVerify";

interface VerificationFormProps {
  address: string;
  loading: boolean;
  phase: VerificationPhase;
  forceRescan: boolean;
  onForceRescanChange: (value: boolean) => void;
  onAddressChange: (value: string) => void;
  onSubmit: SubmitEventHandler<HTMLFormElement>;
}

const TOKEN_ADDRESS_FIELD_ID = "token-contract-address";

// Map each phase to the button label shown during that phase
const BUTTON_LABELS: Record<VerificationPhase, string> = {
  idle: "Analyse",
  verifying: "Analysing...",
  done: "Analyse",
};

export const VerificationForm: React.FC<VerificationFormProps> = ({
  address,
  loading,
  phase,
  forceRescan,
  onForceRescanChange,
  onAddressChange,
  onSubmit,
}) => {
  return (
    <div>
      {/* Main row: address input + submit button */}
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

      {/* Force re-scan toggle — bypasses cache and re-runs all pipeline stages */}
      <div className="mt-3 flex items-center gap-2">
        <Checkbox
          id="force-rescan"
          checked={forceRescan}
          onCheckedChange={(checked) => onForceRescanChange(checked === true)}
          disabled={loading}
          className="ml-1 data-[state=checked]:border-purple-500 data-[state=checked]:bg-purple-500"
        />
        <Label htmlFor="force-rescan" className="cursor-pointer text-sm font-normal tracking-wide text-white/45">
          Force Reverify
        </Label>
      </div>
    </div>
  );
};
