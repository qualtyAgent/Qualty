import type { FC, FormEvent } from "react";

// ============================================
// ScanForm.tsx — Token address input form
// ============================================
// Simple form with a monospace text input for the token contract address
// and a submit button whose label reflects the current scan phase.


import type { ScanPhase } from "../hooks/useScan";

interface ScanFormProps {
  address: string;
  loading: boolean;
  phase: ScanPhase;
  onAddressChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
}

// Map each phase to the button label shown during that phase
const BUTTON_LABELS: Record<ScanPhase, string> = {
  idle: "Scan",
  tokenCheck: "Checking token...",
  browserVerify: "Verifying claims...",
  done: "Scan",
};

export const ScanForm: FC<ScanFormProps> = ({ address, loading, phase, onAddressChange, onSubmit }) => {
  return (
    <form onSubmit={onSubmit} className="mb-8 flex gap-2">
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

      {/* Submit button — disabled while any phase is running */}
      <button
        type="submit"
        disabled={loading}
        className="btn-glow bg-brand rounded-xl px-6 py-3 text-sm font-semibold text-white transition-all duration-200
          hover:brightness-110 disabled:cursor-not-allowed disabled:bg-white/6 disabled:text-gray-500
          disabled:shadow-none"
      >
        {BUTTON_LABELS[phase]}
      </button>
    </form>
  );
};
