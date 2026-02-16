import { useNavigate } from "@tanstack/react-router";
import React from "react";

import type { ClaimInstruction } from "../api/types";
import { TokenCheckForm } from "../features/twitter-check/components/TokenCheckForm";
import { TokenCheckLogPanel } from "../features/twitter-check/components/TokenCheckLogPanel";
import { TokenCheckResultPanel } from "../features/twitter-check/components/TokenCheckResultPanel";
import { useTokenCheck } from "../features/twitter-check/hooks/useTokenCheck";
import { saveBrowserAgentPrefill } from "../lib/browser-agent-prefill";

export const XClaimsPage: React.FC = () => {
  const navigate = useNavigate();
  const { address, result, logs, loading, error, setAddress, handleSubmit } = useTokenCheck();

  const handleSendToBrowserAgent = (claims: ClaimInstruction[], website: string): void => {
    saveBrowserAgentPrefill({ url: website, claims });
    navigate({ to: "/" });
  };

  return (
    <section>
      <div className="mb-10 text-center">
        <h2 className="mb-3 text-[32px] font-bold tracking-tight text-white">Check a Token</h2>
        <p className="text-[15px] leading-relaxed text-gray-400">Paste a contract address to scan for real utility</p>
      </div>

      <TokenCheckForm address={address} loading={loading} onAddressChange={setAddress} onSubmit={handleSubmit} />

      {error && (
        <div
          className="animate-fade-in mb-4 rounded-xl border border-red-500/20 bg-red-500/8 p-4 text-center text-sm
            text-red-400"
        >
          {error}
        </div>
      )}

      <TokenCheckLogPanel logs={logs} loading={loading} />
      <TokenCheckResultPanel result={result} onSendToBrowserAgent={handleSendToBrowserAgent} />
    </section>
  );
};
