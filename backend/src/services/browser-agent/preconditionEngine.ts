// ============================================
// preconditionEngine.ts — Deterministic precondition checks
// ============================================
// Produces explicit missing prerequisites so claim outcomes can use
// untestable + reasonCode instead of ambiguous "ui exists but untested".

import { ClaimLane } from '../../types/claim';
import { ClaimReasonCode } from '../../types/verification';
import { ClaimDataDependency } from './dataDependency';
import { IngressProofState } from './ingressProof';
import { EvidenceArtifact, ExtractedClaim, PreflightReport } from './types';

export interface PreconditionState {
  missing: string[];
  reasonCode: ClaimReasonCode | null;
}

export interface PreconditionInput {
  claim: ExtractedClaim;
  claimTypes: ClaimLane[];
  preflight: PreflightReport;
  authBlocked: boolean;
  authType: string | null;
  evidence?: EvidenceArtifact[];
  dataDependency?: ClaimDataDependency;
  ingressProof?: IngressProofState | null;
}

const EMPTY_DATASET_HINT =
  /\bno (repositories|repos|results|items|records|projects|entries|commits)( yet)?\b|\bempty state\b|\b0 results\b/i;
const API_AUTH_STATUS_CODE_HINT = /\b(401|403)\b/;
const ITEM_INTERACTION_INTENT_HINT = new RegExp(
  [
    '\\b(click|open|select|view|browse|load)\\b.*\\b(repo|repository|file|commit|item|entry|record)\\b',
    '\\bfile tree\\b',
    '\\bdiff\\b',
  ].join('|'),
  'i',
);

function isMissingDatasetPrecondition(input: PreconditionInput): boolean {
  if (input.dataDependency?.datasetDependency !== 'required') return false;

  const intentText = `${input.claim.claim} ${input.claim.passCondition}`;
  const isItemInteractionFlow = ITEM_INTERACTION_INTENT_HINT.test(intentText);
  const hasRealtimeIntent = input.claimTypes.includes('realtime');
  if (!isItemInteractionFlow && !hasRealtimeIntent) return false;

  if (input.ingressProof?.producerPathBroken) return false;
  if (input.ingressProof?.producerPathBlockedByAuth) return false;

  const evidence = input.evidence ?? [];
  const hasExecutionAttempt = evidence.some(
    (e) => e.stage === 'execution_attempted' || e.stage === 'execution_succeeded' || e.stage === 'real_output_observed',
  );
  // If there were execution attempts, still keep precondition missing unless
  // ingress-path proof says the producer path is broken.
  if (hasExecutionAttempt) {
    if (!input.ingressProof) return false;
    if (!input.ingressProof.producerPathUnavailable) return false;
  }

  const hasDatasetEmptySignal = evidence.some((e) =>
    EMPTY_DATASET_HINT.test(`${e.claim_fragment} ${e.location} ${e.payload}`.toLowerCase()),
  );
  return hasDatasetEmptySignal || Boolean(input.ingressProof?.producerPathUnavailable);
}

function hasApiAuthRequiredSignal(input: PreconditionInput): boolean {
  const evidence = input.evidence ?? [];
  const hasApiContext = input.claimTypes.includes('api') || evidence.some((e) => e.type === 'api');
  if (!hasApiContext) return false;

  // If strong success evidence already exists, auth-required should not dominate.
  const hasStrongSuccess = evidence.some(
    (e) =>
      e.type !== 'negative' &&
      e.strength === 'strong' &&
      (e.stage === 'execution_succeeded' || e.stage === 'real_output_observed'),
  );
  if (hasStrongSuccess) return false;

  return evidence.some((e) => {
    if (e.type !== 'api' && e.type !== 'negative') return false;
    if (e.stage === 'capability_detected') return false;
    const text = `${e.location} ${e.payload}`;
    if (!/\/api\b|endpoint|http/i.test(text) && e.type !== 'api') return false;
    return API_AUTH_STATUS_CODE_HINT.test(text);
  });
}

// Initial deterministic checks before/after investigator loops.
export function evaluatePreconditions(input: PreconditionInput): PreconditionState {
  const missing: string[] = [];

  if (input.preflight.cloudflare || input.preflight.authHints.some((h) => /cloudflare|challenge|captcha/i.test(h))) {
    missing.push("The site's security system (CAPTCHA) blocked Qualty from accessing it");
    return { missing, reasonCode: 'ACCESS_BLOCKED' };
  }

  if (input.authBlocked) {
    // If strong execution evidence exists, the auth wall was bypassed despite
    // the flag. Don't block the Judge — let it evaluate the evidence on merit.
    // This mirrors the pattern in hasApiAuthRequiredSignal() below.
    const evidence = input.evidence ?? [];
    const hasStrongSuccess = evidence.some(
      (e) =>
        e.type !== 'negative' &&
        e.strength === 'strong' &&
        (e.stage === 'execution_succeeded' || e.stage === 'real_output_observed'),
    );
    if (!hasStrongSuccess) {
      missing.push(
        `This feature requires a login that Qualty can't provide${input.authType ? ` (${input.authType})` : ''}`,
      );
      return { missing, reasonCode: 'AUTH_REQUIRED' };
    }
  }

  if (input.ingressProof?.producerPathBlockedByAuth) {
    missing.push("The data source behind this feature requires credentials Qualty doesn't have");
    return { missing, reasonCode: 'AUTH_REQUIRED' };
  }

  if (hasApiAuthRequiredSignal(input)) {
    missing.push("The API powering this feature requires credentials Qualty doesn't have");
    return { missing, reasonCode: 'AUTH_REQUIRED' };
  }

  if (isMissingDatasetPrecondition(input)) {
    missing.push(
      "This feature needs live data (active sessions, events, or content) that wasn't available during the scan",
    );
    return { missing, reasonCode: 'MISSING_PRECONDITION' };
  }

  // Do NOT classify "no repo/docs links discovered" as missing preconditions.
  // Those are testable negative signals, not hard blockers.
  return { missing: [], reasonCode: null };
}
