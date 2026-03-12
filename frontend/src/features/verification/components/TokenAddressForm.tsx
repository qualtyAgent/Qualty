import { Search } from "lucide-react";
import { type SubmitEvent, useState } from "react";

import { Button } from "../../../components/ui/button";
import { Checkbox } from "../../../components/ui/checkbox";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";

interface TokenAddressFormProps {
  /** Pre-filled address from URL params. */
  initialAddress?: string;
  /** Called when the form is submitted with the address and force flag. */
  onSubmit: (address: string, force: boolean) => void;
  /** Text shown on the submit button (e.g. "Verify Token", "Scanning..."). */
  buttonLabel?: string;
  /** Disables the submit button and force checkbox (e.g. while a scan is running). */
  disabled?: boolean;
  /**
   * When true, the button is disabled unless the user overrides with force or a new address.
   * The checkbox stays enabled so the user can opt into a re-scan.
   */
  completed?: boolean;
  /** Label for the force-rescan checkbox. */
  forceLabel?: string;
  /** Label shown when the user overrides (force or new address). Defaults to `buttonLabel`. */
  actionLabel?: string;
}

/** HTML `id` for the token address input — used by both `<label>` and `<Input>`. */
const TOKEN_ADDRESS_FIELD_ID = "token-contract-address";

/**
 * Generic token address input form with a force-rescan toggle.
 *
 * Knows nothing about verification phases, scan modes, or routing.
 * The parent page controls the button label, disabled state, and submit handler.
 */
export const TokenAddressForm: React.FC<TokenAddressFormProps> = ({
  initialAddress,
  onSubmit,
  buttonLabel = "Verify Token",
  disabled = false,
  completed = false,
  forceLabel = "Force Reverify",
  actionLabel,
}) => {
  const [address, setAddress] = useState(initialAddress ?? "");
  const [forceRescan, setForceRescan] = useState(false);

  // The parent's disabled/buttonLabel state applies to initialAddress.
  // When the user types a different address, reset to defaults — they're
  // starting a fresh scan, so the button should be enabled with default label.
  const addressChanged = address.trim() !== (initialAddress ?? "");
  // User typed a new address → ignore parent's disabled/completed state
  const hasUserOverride = addressChanged || forceRescan;
  // Actively scanning → disable both button and checkbox
  const effectiveDisabled = addressChanged ? false : disabled;
  // Completed + no override → disable only the button (checkbox stays enabled
  // so the user can check force to re-enable the button)
  const buttonDisabled = effectiveDisabled || (!hasUserOverride && completed);
  // Force checkbox or new address overrides a "completed" label back to the
  // action label — the user is intending to re-scan, not view old results.
  const effectiveLabel = hasUserOverride ? (actionLabel ?? buttonLabel) : buttonLabel;

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    onSubmit(address, forceRescan);
    // Uncheck force after submission so it doesn't persist into the next scan.
    // Both full-scan and quick-scan pages use this component, so this covers both.
    setForceRescan(false);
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
            className="focus-visible:border-brand h-12 rounded-md border border-white/16 bg-[#111111]/80 pl-10 font-mono
              text-sm tracking-[0.015em] text-white placeholder:text-white/35"
          />
        </div>

        <Button
          type="submit"
          disabled={buttonDisabled || address.trim().length === 0}
          className="site-header-font h-12 w-full cursor-pointer rounded-md border border-white/22 bg-white/3 px-6
            text-[11px] font-semibold tracking-[0.12em] text-white/86 uppercase transition-colors duration-200
            hover:bg-white hover:text-black focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:ring-offset-2
            focus-visible:ring-offset-black disabled:pointer-events-auto disabled:cursor-not-allowed
            disabled:border-white/15 disabled:bg-white/2 disabled:text-white/35 disabled:hover:bg-white/2
            disabled:hover:text-white/35 md:w-48"
        >
          {effectiveLabel}
        </Button>
      </form>

      <div className="flex items-center gap-1.5 pt-0.5">
        <Checkbox
          id="force-rescan"
          checked={forceRescan}
          onCheckedChange={(checked) => setForceRescan(checked === true)}
          disabled={effectiveDisabled}
          className="bg-surface-0 size-4 rounded-[3px] border-white/12 data-[state=checked]:border-white/22
            data-[state=checked]:bg-white/15"
        />
        <Label htmlFor="force-rescan" className="cursor-pointer text-xs tracking-wide text-white/72 uppercase">
          {forceLabel}
        </Label>
      </div>
    </div>
  );
};
