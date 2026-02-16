import React from "react";

import type { ClaimInstruction } from "../../../api/types";

interface BrowserAgentFormProps {
  url: string;
  claimsText: string;
  loading: boolean;
  structuredClaims: ClaimInstruction[] | null;
  onUrlChange: (value: string) => void;
  onClaimsTextChange: (value: string) => void;
  onClearStructuredClaims: () => void;
  onSubmit: (event: React.SubmitEvent<HTMLFormElement>) => Promise<void>;
}

export const BrowserAgentForm: React.FC<BrowserAgentFormProps> = ({
  url,
  claimsText,
  loading,
  structuredClaims,
  onUrlChange,
  onClaimsTextChange,
  onClearStructuredClaims,
  onSubmit,
}) => {
  return (
    <form onSubmit={onSubmit} className="mb-8 flex flex-col gap-3">
      <input
        type="url"
        value={url}
        onChange={(event) => onUrlChange(event.target.value)}
        placeholder="Website URL (e.g. https://uniswap.org)"
        autoComplete="off"
        spellCheck={false}
        required
        className="input-glow bg-surface-2 focus:border-brand/40 rounded-xl border border-white/8 px-4 py-3 text-sm
          text-white placeholder-gray-500 transition-all duration-200 focus:outline-none"
      />

      {structuredClaims ? (
        <div className="bg-surface-2 rounded-xl border border-white/8 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-medium text-gray-400">
              {structuredClaims.length} structured claim{structuredClaims.length !== 1 ? "s" : ""} loaded
            </span>
            <button
              type="button"
              onClick={onClearStructuredClaims}
              className="text-[11px] text-gray-500 transition-colors hover:text-gray-400"
            >
              Clear
            </button>
          </div>

          <ul className="flex flex-col gap-1">
            {structuredClaims.map((claim) => (
              <li key={`${claim.claim}-${claim.verify}`} className="text-[12px] text-gray-400">
                <span className="font-medium text-gray-300">{claim.claim}</span>
                <span className="ml-1.5 text-gray-600">- {claim.verify}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <textarea
          value={claimsText}
          onChange={(event) => onClaimsTextChange(event.target.value)}
          placeholder={`\
One claim per line, e.g.:
Look for a swap interface where users can trade tokens
Check if there is a staking or yield farming feature
Verify the site has a working bridge between chains`}
          rows={5}
          required
          className="input-glow bg-surface-2 focus:border-brand/40 resize-none rounded-xl border border-white/8 px-4
            py-3 text-sm leading-relaxed text-white placeholder-gray-500 transition-all duration-200 focus:outline-none"
        />
      )}

      <button
        type="submit"
        disabled={loading}
        className="btn-glow bg-brand self-end rounded-xl px-6 py-3 text-sm font-semibold text-white transition-all
          duration-200 hover:brightness-110 disabled:cursor-not-allowed disabled:bg-white/6 disabled:text-gray-500
          disabled:shadow-none"
      >
        {loading ? "Testing..." : "Test"}
      </button>
    </form>
  );
};
