import { useState, type SubmitEvent } from "react";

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
  extracting: "Verifying...",
  queued: "Verifying...",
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
    <div>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4 md:flex-row">
        <div className="relative flex-1">
          <label htmlFor={TOKEN_ADDRESS_FIELD_ID} className="sr-only">
            Token contract address
          </label>
          <Input
            id={TOKEN_ADDRESS_FIELD_ID}
            name={TOKEN_ADDRESS_FIELD_ID}
            type="text"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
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
          className="site-display-font h-14 min-w-40 cursor-pointer rounded-lg border border-purple-500 bg-black px-10
            text-sm font-bold tracking-[0.18em] text-purple-300 uppercase hover:bg-purple-500 hover:text-white
            disabled:cursor-not-allowed disabled:border-white/25 disabled:bg-black disabled:text-white/45"
        >
          {BUTTON_LABELS[phase]}
        </Button>
      </form>

      {/* Force re-verify toggle — bypasses cache and re-runs all pipeline stages */}
      <div className="mt-3 flex items-center gap-2">
        <Checkbox
          id="force-rescan"
          checked={forceRescan}
          onCheckedChange={(checked) => setForceRescan(checked === true)}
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
