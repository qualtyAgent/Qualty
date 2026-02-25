import { useState, type SubmitEvent } from "react";
import { Search } from "lucide-react";

import { Button } from "../../../components/ui/button";
import { Checkbox } from "../../../components/ui/checkbox";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";

import type { VerificationPhase } from "../types";

interface VerificationFormProps {
  /** Current pipeline phase — controls button label and disabled state. */
  phase: VerificationPhase;
  /** `true` while the SSE stream is in progress. */
  loading: boolean;
  /** Called on submit with the entered address and force-rescan flag. */
  onVerify: (address: string, force: boolean) => void;
  /** Pre-filled address from URL search params (e.g. when redirected from the landing page). */
  initialAddress?: string;
}

/** HTML `id` for the token address input — used by both `<label>` and `<Input>`. */
const TOKEN_ADDRESS_FIELD_ID = "token-contract-address";

/** Maps each pipeline phase to the button label shown during that phase. */
const BUTTON_LABELS: Record<VerificationPhase, string> = {
  idle: "Verify",
  extracting: "Verifying",
  queued: "Verifying",
  completed: "Verify",
};

/**
 * Token CA input form with force-rescan toggle.
 *
 * Owns its own form state (address, forceRescan) and calls
 * {@link onVerify} when the user submits. Accepts an optional
 * `initialAddress` to pre-fill the input from URL search params.
 */
export const VerificationForm: React.FC<VerificationFormProps> = ({ phase, loading, onVerify, initialAddress }) => {
  // Form owns its own input state — the parent hook only cares about pipeline lifecycle
  const [address, setAddress] = useState(initialAddress ?? "");
  const [forceRescan, setForceRescan] = useState(false);

  // On submit, pass the current form values up to the pipeline hook
  const handleSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    onVerify(address, forceRescan);
  };

  return (
    <div className="space-y-3">
      <form onSubmit={handleSubmit} className="flex flex-col gap-2.5 md:flex-row md:items-stretch">
        <div className="relative flex-1">
          <label htmlFor={TOKEN_ADDRESS_FIELD_ID} className="sr-only">
            Token contract address
          </label>
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-white/45" />
          <Input
            id={TOKEN_ADDRESS_FIELD_ID}
            name={TOKEN_ADDRESS_FIELD_ID}
            type="text"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder="Enter token contract address to verify..."
            autoComplete="off"
            spellCheck={false}
            inputMode="text"
            enterKeyHint="search"
            required
            className="h-12 rounded-md border border-white/16 bg-[#111111]/80 pl-10 font-mono text-sm text-white
              tracking-[0.015em] placeholder:text-white/35 focus:border-purple-400/75 focus-visible:ring-2
              focus-visible:ring-purple-400/35"
          />
        </div>

        <Button
          type="submit"
          disabled={loading || address.trim().length === 0}
          className="site-header-font h-12 w-full min-w-[10.75rem] cursor-pointer rounded-md border border-white/22
            bg-white/[0.03] px-6 text-[11px] font-semibold tracking-[0.12em] text-white/86 uppercase
            md:w-auto
            transition-colors duration-200 hover:bg-white hover:text-black focus-visible:ring-2
            focus-visible:ring-white/40 focus-visible:ring-offset-2 focus-visible:ring-offset-black
            disabled:cursor-not-allowed disabled:border-white/15 disabled:bg-white/[0.02] disabled:text-white/35
            disabled:hover:bg-white/[0.02] disabled:hover:text-white/35"
        >
          {BUTTON_LABELS[phase]} Token
        </Button>
      </form>

      {/* Force re-verify toggle — bypasses cache and re-runs all pipeline stages */}
      <div className="flex items-center gap-1.5 pt-0.5">
        <Checkbox
          id="force-rescan"
          checked={forceRescan}
          onCheckedChange={(checked) => setForceRescan(checked === true)}
          disabled={loading}
          className="size-4 rounded-[3px] border-white/12 bg-[#050505]
            data-[state=checked]:border-white/22 data-[state=checked]:bg-white/15"
        />
        <Label htmlFor="force-rescan" className="cursor-pointer text-xs tracking-wide text-white/72 uppercase">
          Force Reverify
        </Label>
      </div>
    </div>
  );
};
