import React from "react";

import type { VerificationResult } from "../../../api/types";
import { ClaimVerification } from "../../../components/ClaimVerification";

interface BrowserAgentResultPanelProps {
  verification: VerificationResult | null;
}

export const BrowserAgentResultPanel: React.FC<BrowserAgentResultPanelProps> = ({ verification }) => {
  if (!verification) return null;

  return (
    <div className="animate-fade-in">
      <ClaimVerification verification={verification} />
    </div>
  );
};
