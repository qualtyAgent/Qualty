// ============================================
// tools/reportEvidence.ts — Record structured evidence for the Judge
// ============================================

import { EvidenceArtifact } from "../types";
import { VerifyLogger } from "../logger";

// Execute the "report_evidence" tool — record a piece of structured evidence.
// Pushes the artifact into the evidence array and logs it.
export function executeReportEvidence(
  toolInput: Record<string, unknown>,
  evidence: EvidenceArtifact[],
  vlog: VerifyLogger,
): { text: string; guidanceRequested: boolean } {
  const artifact: EvidenceArtifact = {
    type: toolInput.type as EvidenceArtifact["type"],
    claim_fragment: toolInput.claim_fragment as string,
    location: toolInput.location as string,
    payload: toolInput.payload as string,
    strength: toolInput.strength as EvidenceArtifact["strength"],
  };

  evidence.push(artifact);
  vlog.log(`  [evidence] type=${artifact.type} strength=${artifact.strength} fragment="${artifact.claim_fragment}"`);
  vlog.log(`    location: ${artifact.location}`);
  vlog.log(`    payload: ${artifact.payload.slice(0, 300)}`);

  return {
    text: `Evidence recorded: [${artifact.type}/${artifact.strength}] ${artifact.claim_fragment}`,
    guidanceRequested: false,
  };
}
