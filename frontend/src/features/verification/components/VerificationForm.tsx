import { Search } from "lucide-react";
import { type SubmitEvent, useState } from "react";

import { Button } from "../../../components/ui/button";
import { Checkbox } from "../../../components/ui/checkbox";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { cn } from "../../../lib/utils";
import { useVerificationStore } from "../store";
import type { ScanMode, VerificationPhase } from "../types";

interface VerificationFormProps {
  /** Pre-filled address from URL params (e.g. when navigating from the landing page). */
  initialAddress?: string;
  /**
   * Optional verify handler — takes priority over the store's `handleVerify`.
   * Used on pages without a verification lifecycle (e.g. `/dashboard` home)
   * where the form just navigates to `/dashboard/:address`.
   */
  onVerify?: (address: string, force: boolean) => void;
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

/** Shared classes for mode toggle buttons (idle + active states). */
const MODE_BUTTON_BASE = `cursor-pointer rounded-md px-3 py-1.5 text-[10px] font-semibold tracking-[0.1em] uppercase
  transition-all duration-150`;

/**
 * Token CA input form with mode toggle (Full Scan / Qualty Sprinter)
 * and force-rescan toggle.
 *
 * Reads pipeline phase, loading state, scan mode, and the verify action
 * from the Zustand verification store.
 */
export const VerificationForm: React.FC<VerificationFormProps> = ({ initialAddress, onVerify }) => {
  // Lifecycle state from the Zustand store
  const formPhase = useVerificationStore((s) => s.formPhase);
  const storeVerify = useVerificationStore((s) => s.handleVerify);
  const mode = useVerificationStore((s) => s.mode);
  const sync = useVerificationStore((s) => s.sync);

  // Pages with a lifecycle hook (e.g. /dashboard/:address) rely on the store's handler.
  // Pages without one (e.g. /dashboard home) pass their own onVerify prop.
  const handleVerify = onVerify ?? storeVerify;

  // Form owns its own input state — the store only cares about pipeline lifecycle
  const [address, setAddress] = useState(initialAddress ?? "");
  const [forceRescan, setForceRescan] = useState(false);

  // The store's formPhase only applies to the token currently being verified.
  // If the user typed a different address (or there's no initialAddress, e.g. on /dashboard),
  // ignore the store phase and treat it as idle — this is a fresh verification.
  const isSameAddress = address.trim() === (initialAddress ?? "");
  const effectivePhase: VerificationPhase = isSameAddress ? formPhase : "idle";
  // True while the pipeline is running (SSE extraction or queued for browser verification)
  const isVerifying = effectivePhase === "extracting" || effectivePhase === "queued";
  const alreadyVerified = effectivePhase === "completed" && !forceRescan;

  /** Switch scan mode — updates the store so the lifecycle hook reads it. */
  const setMode = (nextMode: ScanMode): void => {
    if (nextMode === mode || isVerifying) return;
    sync({ mode: nextMode });
  };

  // On submit, pass the current form values to the lifecycle action in the store
  const handleSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    handleVerify(address, forceRescan);
  };

  return (
    <div className="space-y-3">
      {/* Mode toggle — Full Scan vs Qualty Sprinter */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setMode("full")}
          disabled={isVerifying}
          className={cn(
            MODE_BUTTON_BASE,
            mode === "full"
              ? "border-brand/45 bg-brand/12 border text-purple-200"
              : "border border-white/10 bg-white/3 text-white/50 hover:bg-white/6 hover:text-white/70",
            isVerifying && "cursor-not-allowed opacity-50",
          )}
        >
          Full Scan
        </button>
        <button
          type="button"
          onClick={() => setMode("sprinter")}
          disabled={isVerifying}
          className={cn(
            MODE_BUTTON_BASE,
            mode === "sprinter"
              ? "border-brand/45 bg-brand/12 border text-purple-200"
              : "border border-white/10 bg-white/3 text-white/50 hover:bg-white/6 hover:text-white/70",
            isVerifying && "cursor-not-allowed opacity-50",
          )}
        >
          Qualty Sprinter
        </button>
      </div>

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
            className="h-12 rounded-md border border-white/16 bg-[#111111]/80 pl-10 font-mono text-sm tracking-[0.015em]
              text-white placeholder:text-white/35 focus:border-purple-400/75 focus-visible:ring-2
              focus-visible:ring-purple-400/35"
          />
        </div>

        <Button
          type="submit"
          disabled={isVerifying || address.trim().length === 0 || alreadyVerified}
          className="site-header-font h-12 w-full cursor-pointer rounded-md border border-white/22 bg-white/3 px-6
            text-[11px] font-semibold tracking-[0.12em] text-white/86 uppercase transition-colors duration-200
            hover:bg-white hover:text-black focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:ring-offset-2
            focus-visible:ring-offset-black disabled:cursor-not-allowed disabled:border-white/15 disabled:bg-white/2
            disabled:text-white/35 disabled:hover:bg-white/2 disabled:hover:text-white/35 md:w-48"
        >
          {alreadyVerified ? "Already Verified" : `${BUTTON_LABELS[effectivePhase]} Token`}
        </Button>
      </form>

      {/* Force re-verify toggle — only shown in full scan mode (sprinter has no cache) */}
      {mode === "full" && (
        <div className="flex items-center gap-1.5 pt-0.5">
          <Checkbox
            id="force-rescan"
            checked={forceRescan}
            onCheckedChange={(checked) => setForceRescan(checked === true)}
            disabled={isVerifying}
            className="bg-surface-0 size-4 rounded-[3px] border-white/12 data-[state=checked]:border-white/22
              data-[state=checked]:bg-white/15"
          />
          <Label htmlFor="force-rescan" className="cursor-pointer text-xs tracking-wide text-white/72 uppercase">
            Force Reverify
          </Label>
        </div>
      )}
    </div>
  );
};
