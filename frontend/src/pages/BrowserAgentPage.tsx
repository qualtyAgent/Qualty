import { Link } from "@tanstack/react-router";
import React from "react";

import { BrowserAgentForm } from "../features/browser-agent/components/BrowserAgentForm";
import { BrowserAgentLogPanel } from "../features/browser-agent/components/BrowserAgentLogPanel";
import { BrowserAgentResultPanel } from "../features/browser-agent/components/BrowserAgentResultPanel";
import { useBrowserVerification } from "../features/browser-agent/hooks/useBrowserVerification";

export const BrowserAgentPage: React.FC = () => {
  const {
    url,
    claimsText,
    structuredClaims,
    verification,
    logs,
    loading,
    error,
    setUrl,
    setClaimsText,
    clearStructuredClaims,
    handleSubmit,
  } = useBrowserVerification();

  return (
    <section>
      <div className="mb-10 text-center">
        <h2 className="mb-3 text-[32px] font-bold tracking-tight text-white">Test Browser Agent</h2>
        <p className="text-[15px] leading-relaxed text-gray-400">
          Paste a website URL and write claim verification instructions
        </p>
        <Link
          to="/x-claims"
          className="mt-3 inline-block text-[12px] text-gray-500 underline decoration-gray-700 underline-offset-2
            transition-colors hover:text-gray-400"
        >
          Need claims first? Run X check
        </Link>
      </div>

      <BrowserAgentForm
        url={url}
        claimsText={claimsText}
        loading={loading}
        structuredClaims={structuredClaims}
        onUrlChange={setUrl}
        onClaimsTextChange={setClaimsText}
        onClearStructuredClaims={clearStructuredClaims}
        onSubmit={handleSubmit}
      />

      {error && (
        <div
          className="animate-fade-in mb-4 rounded-xl border border-red-500/20 bg-red-500/8 p-4 text-center text-sm
            text-red-400"
        >
          {error}
        </div>
      )}

      <BrowserAgentLogPanel logs={logs} loading={loading} />
      <BrowserAgentResultPanel verification={verification} />
    </section>
  );
};
