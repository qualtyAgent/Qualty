import React from "react";

import type { CheckResult, ClaimInstruction } from "../../../api/types";
import { TokenCard } from "../../../components/TokenCard";
import { TwitterClaims } from "../../../components/TwitterClaims";

interface TokenCheckResultPanelProps {
  result: CheckResult | null;
  onSendToBrowserAgent: (claims: ClaimInstruction[], website: string) => void;
}

export const TokenCheckResultPanel: React.FC<TokenCheckResultPanelProps> = ({ result, onSendToBrowserAgent }) => {
  if (!result || !result.token) return null;

  return (
    <div className="animate-fade-in">
      <TokenCard token={result.token} tier1={result.tier1} />
      {result.twitter && (
        <TwitterClaims twitter={result.twitter} website={result.token.website} onSendToAgent={onSendToBrowserAgent} />
      )}
    </div>
  );
};
