// ============================================
// tools/reportEvidence.ts — Record structured evidence for the Judge
// ============================================
// Accepts the Investigator's evidence and pushes it into the evidence array.
// Handles the "stage" field: if the LLM provides it, use it directly.
// If missing (backward compat), infer from type+strength via inferStage().

import { VerifyLogger } from '../logger';
import { EvidenceArtifact, EvidenceStage, inferStage } from '../types';

// Execute the "report_evidence" tool — record a piece of structured evidence.
// Pushes the artifact into the evidence array and logs it.
// The stage field tracks activation progress (how far we got in testing the feature).
export function executeReportEvidence(
  toolInput: Record<string, unknown>,
  evidence: EvidenceArtifact[],
  vlog: VerifyLogger,
): { text: string; guidanceRequested: boolean } {
  // Extract the standard fields from the tool input
  const type = toolInput.type as EvidenceArtifact['type'];
  const strength = toolInput.strength as EvidenceArtifact['strength'];

  // Validate that type and strength are valid enum values, not arbitrary strings.
  // LLMs occasionally pass unexpected values like type="video" — truthy but invalid.
  const VALID_TYPES = new Set(['ui', 'api', 'doc', 'code', 'negative']);
  const VALID_STRENGTHS = new Set(['strong', 'medium', 'weak']);
  if (type && !VALID_TYPES.has(type)) {
    return {
      text: `Error: invalid evidence type "${type}". Must be one of: ui, api, doc, code, negative`,
      guidanceRequested: false,
    };
  }
  if (strength && !VALID_STRENGTHS.has(strength)) {
    return {
      text: `Error: invalid evidence strength "${strength}". Must be one of: strong, medium, weak`,
      guidanceRequested: false,
    };
  }

  // Guard: LLMs occasionally omit required fields or pass undefined values.
  // Without this, downstream code crashes on .slice() or .includes() of undefined.
  if (!type || !strength || !toolInput.claim_fragment || !toolInput.payload) {
    const missing = [
      !type && 'type',
      !strength && 'strength',
      !toolInput.claim_fragment && 'claim_fragment',
      !toolInput.payload && 'payload',
    ]
      .filter(Boolean)
      .join(', ');
    return {
      text: `Error: report_evidence requires type, strength, claim_fragment, and payload. Missing: ${missing}`,
      guidanceRequested: false,
    };
  }

  // Resolve the stage field — use the LLM's value if provided, otherwise infer
  // from type+strength for backward compatibility with older prompts/calls.
  const rawStage = toolInput.stage as EvidenceStage | undefined;
  const stage: EvidenceStage = rawStage || inferStage(type, strength);

  const artifact: EvidenceArtifact = {
    type,
    claim_fragment: toolInput.claim_fragment as string,
    location: toolInput.location as string,
    payload: toolInput.payload as string,
    strength,
    stage,
  };

  evidence.push(artifact);

  // Log with stage for visibility — helps debug activation progress in logs
  const inferred = rawStage ? '' : ' (inferred)';
  vlog.log(
    `\
  [evidence] type=${artifact.type} strength=${artifact.strength} \
stage=${artifact.stage}${inferred} fragment="${artifact.claim_fragment}"`,
  );
  vlog.log(`    location: ${artifact.location}`);
  vlog.log(`    payload: ${artifact.payload.slice(0, 300)}`);

  return {
    text: `Evidence recorded: [${artifact.type}/${artifact.strength}/${artifact.stage}] ${artifact.claim_fragment}`,
    guidanceRequested: false,
  };
}
