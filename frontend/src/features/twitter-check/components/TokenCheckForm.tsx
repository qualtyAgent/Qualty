import React from "react";

interface TokenCheckFormProps {
  address: string;
  loading: boolean;
  onAddressChange: (value: string) => void;
  onSubmit: (event: React.SubmitEvent<HTMLFormElement>) => Promise<void>;
}

export const TokenCheckForm: React.FC<TokenCheckFormProps> = ({ address, loading, onAddressChange, onSubmit }) => {
  return (
    <form onSubmit={onSubmit} className="mb-8 flex gap-2">
      <input
        type="text"
        value={address}
        onChange={(event) => onAddressChange(event.target.value)}
        placeholder="Token address"
        autoComplete="off"
        spellCheck={false}
        required
        className="input-glow bg-surface-2 focus:border-brand/40 flex-1 rounded-xl border border-white/8 px-4 py-3
          font-mono text-sm text-white placeholder-gray-500 transition-all duration-200 focus:outline-none"
      />

      <button
        type="submit"
        disabled={loading}
        className="btn-glow bg-brand rounded-xl px-6 py-3 text-sm font-semibold text-white transition-all duration-200
          hover:brightness-110 disabled:cursor-not-allowed disabled:bg-white/6 disabled:text-gray-500
          disabled:shadow-none"
      >
        {loading ? "Checking..." : "Check"}
      </button>
    </form>
  );
};
