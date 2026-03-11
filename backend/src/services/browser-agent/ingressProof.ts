// ============================================
// ingressProof.ts — Deterministic ingress-path proof model
// ============================================
// Converts raw evidence into a conservative producer-path state:
// - broken => claim-coupled negative proof for required dataset ingress
// - blocked/unavailable => untestable

import { ClaimLane } from '../../types/claim';
import { ClaimDataDependency } from './dataDependency';
import { EvidenceArtifact, ExtractedClaim, InvestigationStats, PreflightReport } from './types';

export interface IngressProofState {
  producerPathFound: boolean;
  producerPathAttempted: boolean;
  producerPathBroken: boolean;
  producerPathBlockedByAuth: boolean;
  producerPathUnavailable: boolean;
  brokenSignals: string[];
  attemptSignals: string[];
}

interface EvaluateIngressProofInput {
  claim: ExtractedClaim;
  claimTypes: ClaimLane[];
  dataDependency: ClaimDataDependency;
  evidence: EvidenceArtifact[];
  preflight: PreflightReport;
  stats?: InvestigationStats;
}

const EMPTY_DATASET_HINT = new RegExp(
  [
    '\\bno (repositories|repos|results|items|records|projects|entries|commits|activity)( yet)?\\b',
    '\\bempty state\\b',
    '\\b0 results\\b',
    '\\bwaiting for commits\\b',
    '\\bno recent activity\\b',
  ].join('|'),
  'i',
);
const AUTH_HINT =
  /\b(401|403|unauthorized|forbidden|requires?\s+auth(?:entication)?|auth(?:entication)?\s+required)\b/i;
const API_PATH_HINT = /\/api\b|endpoint|http\s+\d{3}|status\s+\d{3}|token|bearer|authorization/i;
const API_BROKEN_HINT = /\b(404|5\d\d|not found|server error|err_failed)\b/i;
const API_FOUND_HINT = /\b(200|201|202|204|301|302|401|403|405|endpoint exists|reachable)\b/i;
const REALTIME_BROKEN_HINT =
  /disconnected.*no websocket transport connected|no live signals after 10 seconds|waiting for commits/i;
const REALTIME_FOUND_HINT = /websocket|eventsource|sse|stream|subscribe|live/i;
const NO_SAFE_ACTION_HINT = /no safe input\+action pair/i;
const DOC_ENTRY_HINT = /skill\.md|skills?\.md|docs?|manual|readme|installation|install instructions/i;

function hasStrongPositiveEvidence(evidence: EvidenceArtifact[]): boolean {
  return evidence.some(
    (e) =>
      e.type !== 'negative' &&
      e.strength === 'strong' &&
      (e.stage === 'execution_succeeded' || e.stage === 'real_output_observed'),
  );
}

function claimRequiresDocEntrypoint(claim: ExtractedClaim): boolean {
  const text = `${claim.claim} ${claim.passCondition}`.toLowerCase();
  return DOC_ENTRY_HINT.test(text);
}

function preflightAdvertisesDocEntrypoint(preflight: PreflightReport): boolean {
  const preflightText = [
    ...preflight.navLinks,
    ...preflight.footerLinks,
    ...preflight.knownEndpoints.map((endpoint) => endpoint.url),
  ]
    .join(' ')
    .toLowerCase();
  return DOC_ENTRY_HINT.test(preflightText);
}

function summarizeArtifact(artifact: EvidenceArtifact): string {
  return artifact.payload.slice(0, 120);
}

export function evaluateIngressProof(input: EvaluateIngressProofInput): IngressProofState {
  const evidence = input.evidence ?? [];
  const stats = input.stats;
  const brokenSignals: string[] = [];
  const attemptSignals: string[] = [];

  // Only check auth hints in negative or early-stage evidence — NOT in successful
  // execution evidence. When the agent successfully authenticates (e.g. Phantom wallet),
  // the success artifacts contain auth-related URLs like "/platform/auth/verify → 200".
  // The word "auth" in those URL paths would false-positive the regex. By restricting
  // to negative/interaction_possible evidence, we only flag auth when the agent was
  // actually BLOCKED by it (e.g. "401 Unauthorized", "requires authentication").
  const hasAuthBlockEvidence = evidence.some(
    (e) =>
      (e.type === 'negative' || e.stage === 'interaction_possible') && AUTH_HINT.test(`${e.location} ${e.payload}`),
  );
  const producerPathBlockedByAuth = hasAuthBlockEvidence;

  const hasEmptyDatasetSignal = evidence.some((e) => EMPTY_DATASET_HINT.test(`${e.location} ${e.payload}`));
  const hasNoSafeActionSignal = evidence.some((e) => NO_SAFE_ACTION_HINT.test(e.payload));

  const apiEvidence = evidence.filter((e) => API_PATH_HINT.test(`${e.location} ${e.payload}`));
  const apiBrokenArtifacts = apiEvidence.filter(
    (e) =>
      (e.type === 'negative' || e.stage === 'negative' || e.stage === 'execution_attempted') &&
      (e.strength === 'medium' || e.strength === 'strong') &&
      API_BROKEN_HINT.test(`${e.location} ${e.payload}`),
  );
  const apiFoundArtifacts = apiEvidence.filter((e) => API_FOUND_HINT.test(`${e.location} ${e.payload}`));

  const realtimeBrokenArtifacts = evidence.filter(
    (e) =>
      (e.type === 'negative' || e.stage === 'negative') &&
      (e.strength === 'medium' || e.strength === 'strong') &&
      REALTIME_BROKEN_HINT.test(`${e.location} ${e.payload}`),
  );
  const realtimeFoundArtifacts = evidence.filter((e) => {
    const text = `${e.location} ${e.payload}`;
    if (e.type === 'negative' || e.stage === 'negative') return false;
    if (REALTIME_BROKEN_HINT.test(text)) return false;
    return REALTIME_FOUND_HINT.test(text);
  });

  const doc404Artifact = evidence.find(
    (e) =>
      /skill\.md|skills?\.md|docs?|manual|readme/i.test(`${e.location} ${e.payload}`) &&
      /404|not found/i.test(`${e.location} ${e.payload}`),
  );

  const producerPathAttempted =
    (stats ? stats.httpRequestAttempts > 0 || stats.uiExecutionAttempts > 0 : false) ||
    evidence.some(
      (e) =>
        e.stage === 'execution_attempted' || e.stage === 'execution_succeeded' || e.stage === 'real_output_observed',
    );
  if (producerPathAttempted) {
    attemptSignals.push('execution_attempted_or_http_probe');
  }

  const producerPathFound =
    // "Found" means we observed an actual producer path signal, not just that
    // we attempted a probe. Probe counts belong to producerPathAttempted.
    apiFoundArtifacts.length > 0 || realtimeFoundArtifacts.length > 0 || producerPathBlockedByAuth;

  const hasStrongPositive = hasStrongPositiveEvidence(evidence);
  let producerPathBroken = false;

  const apiIngressExpected =
    input.claimTypes.includes('api') || input.dataDependency.ingressKindHints.includes('api_write');
  const realtimeIngressExpected =
    input.claimTypes.includes('realtime') || input.dataDependency.ingressKindHints.includes('realtime_source');
  const docsRequiredByClaim = claimRequiresDocEntrypoint(input.claim);
  const docsAdvertisedBySite = preflightAdvertisesDocEntrypoint(input.preflight);

  if (!hasStrongPositive) {
    if (apiIngressExpected) {
      const all404Summary = evidence.some((e) => /all deterministic api candidates returned 404/i.test(e.payload));
      if (all404Summary || apiBrokenArtifacts.length >= 2) {
        producerPathBroken = true;
        if (all404Summary) {
          const summaryArtifact = evidence.find((e) =>
            /all deterministic api candidates returned 404/i.test(e.payload),
          );
          if (summaryArtifact) brokenSignals.push(summarizeArtifact(summaryArtifact));
        } else {
          brokenSignals.push(...apiBrokenArtifacts.slice(0, 2).map(summarizeArtifact));
        }
      }
    }

    if (!producerPathBroken && realtimeIngressExpected && realtimeBrokenArtifacts.length > 0) {
      producerPathBroken = true;
      brokenSignals.push(...realtimeBrokenArtifacts.slice(0, 2).map(summarizeArtifact));
    }

    if (!producerPathBroken && doc404Artifact) {
      const docsCoupledToApiIngress =
        apiIngressExpected &&
        docsAdvertisedBySite &&
        !producerPathFound &&
        (apiBrokenArtifacts.length > 0 || hasEmptyDatasetSignal || hasNoSafeActionSignal);

      if (docsRequiredByClaim || docsCoupledToApiIngress) {
        producerPathBroken = true;
        brokenSignals.push(summarizeArtifact(doc404Artifact));
        if (docsCoupledToApiIngress && !docsRequiredByClaim) {
          brokenSignals.push("The advertised documentation page doesn't exist, and no alternative was found.");
        }
      }
    }
  }

  const producerPathUnavailable =
    input.dataDependency.datasetDependency === 'required' &&
    !producerPathBroken &&
    !producerPathBlockedByAuth &&
    (hasEmptyDatasetSignal || hasNoSafeActionSignal || (!producerPathFound && !producerPathAttempted));

  return {
    producerPathFound,
    producerPathAttempted,
    producerPathBroken,
    producerPathBlockedByAuth,
    producerPathUnavailable,
    brokenSignals,
    attemptSignals,
  };
}

export function summarizeIngressProof(state: IngressProofState): string {
  const core =
    `found=${state.producerPathFound} attempted=${state.producerPathAttempted} ` +
    `broken=${state.producerPathBroken} blockedAuth=${state.producerPathBlockedByAuth} ` +
    `unavailable=${state.producerPathUnavailable}`;
  const signals = state.brokenSignals.length > 0 ? ` signals=${state.brokenSignals.join(' | ')}` : '';
  return `${core}${signals}`;
}
