// ============================================
// ScanForm.tsx — Token address input form
// ============================================
// Simple form with a monospace text input for the token contract address
// and a submit button whose label reflects the current verification phase.

import type { SubmitEventHandler } from "react";

import type { VerifyPhase } from "../hooks/useVerify";

interface ScanFormProps {
  address: string;
  loading: boolean;
  phase: VerifyPhase;
  forceRescan: boolean;
  onForceRescanChange: (value: boolean) => void;
  onAddressChange: (value: string) => void;
  onSubmit: SubmitEventHandler<HTMLFormElement>;
}

// Map each phase to the button label shown during that phase
const BUTTON_LABELS: Record<VerifyPhase, string> = {
  idle: "Verify",
  verifying: "Verifying...",
  done: "Verify",
};

export const ScanForm: React.FC<ScanFormProps> = ({
  address,
  loading,
  phase,
  forceRescan,
  onForceRescanChange,
  onAddressChange,
  onSubmit,
}) => {
  return (
    <div className="mb-8">
      {/* Main row: address input + submit button */}
      <form onSubmit={onSubmit} className="flex gap-2">
        {/* Token address input — monospace font for contract addresses */}
        <input
          type="text"
          value={address}
          onChange={(event) => onAddressChange(event.target.value)}
          placeholder="Token contract address"
          autoComplete="off"
          spellCheck={false}
          required
          className="input-glow bg-surface-2 focus:border-brand/40 flex-1 rounded-xl border border-white/8 px-4 py-3
            font-mono text-sm text-white placeholder-gray-500 transition-all duration-200 focus:outline-none"
        />

        {/* Submit button — disabled while verification is running */}
        <button
          type="submit"
          disabled={loading}
          className="btn-glow bg-brand rounded-xl px-6 py-3 text-sm font-semibold text-white transition-all
            duration-200 hover:brightness-110 disabled:cursor-not-allowed disabled:bg-white/6 disabled:text-gray-500
            disabled:shadow-none"
        >
          {BUTTON_LABELS[phase]}
        </button>
      </form>

      {/* Force re-scan toggle — bypasses cache and re-runs all pipeline stages */}
      <label className="mt-3 inline-flex cursor-pointer items-center gap-2 text-xs text-gray-400">
        <input
          type="checkbox"
          checked={forceRescan}
          onChange={(event) => onForceRescanChange(event.target.checked)}
          disabled={loading}
          className="accent-brand h-3.5 w-3.5 rounded"
        />
        Force re-scan
      </label>
    </div>
  );
};
