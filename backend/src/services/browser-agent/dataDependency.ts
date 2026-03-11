// ============================================
// dataDependency.ts — Deterministic claim data-dependency classification
// ============================================
// Distinguishes claims that REQUIRE dataset ingress from claims that can be
// evaluated structurally/read-only.

import { ClaimLane } from '../../types/claim';
import { ExtractedClaim } from './types';

export type DatasetDependency = 'required' | 'optional' | 'none';
export type IngressKindHint = 'ui_create' | 'api_write' | 'realtime_source' | 'unknown';

export interface ClaimDataDependency {
  datasetDependency: DatasetDependency;
  ingressExpected: boolean;
  ingressKindHints: IngressKindHint[];
}

const STATIC_ONLY_HINT = new RegExp(
  [
    '\\b(about|pricing|terms|privacy|faq|landing page|homepage)\\b',
    '\\b(link exists|navigation link|badge|logo|text appears)\\b',
    '\\b(docs?|documentation|manual|readme)\\b',
  ].join('|'),
  'i',
);

const DATA_REQUIRED_HINT = new RegExp(
  [
    '\\b(real[- ]?time|live|stream|feed|timeline|activity)\\b',
    '\\b(commit|commits|diff|history|entries|records|rows|transactions|events)\\b',
    '\\b(create|submit|post|write|save|upload|import|publish|ingest|trigger)\\b',
    '\\b(updates?|new .* appears?|returns .* id|returns success)\\b',
  ].join('|'),
  'i',
);

const API_WRITE_HINT = /\b(api|endpoint|post|put|patch|delete|commit|create|submit|write|save|upload|webhook)\b/i;
const REALTIME_HINT = /\b(realtime|real-time|live|stream|feed|websocket|eventsource|sse|subscribe)\b/i;
const UI_CREATE_HINT = /\b(create|new|add|upload|import|submit|generate|compose|publish|invite)\b/i;

const READ_ONLY_OPTIONAL_HINT = /\b(dashboard|viewer|browser|table|list|leaderboard|overview|analytics)\b/i;

function dedupeHints(hints: IngressKindHint[]): IngressKindHint[] {
  return [...new Set(hints)];
}

export function classifyClaimDataDependency(claim: ExtractedClaim, claimTypes: ClaimLane[]): ClaimDataDependency {
  const text = `${claim.claim} ${claim.passCondition}`.toLowerCase();
  const hints: IngressKindHint[] = [];

  if (API_WRITE_HINT.test(text)) hints.push('api_write');
  if (REALTIME_HINT.test(text) || claimTypes.includes('realtime')) hints.push('realtime_source');
  if (UI_CREATE_HINT.test(text)) hints.push('ui_create');
  if (hints.length === 0) hints.push('unknown');

  const ingressKindHints = dedupeHints(hints);
  const hasConcreteIngressHint = ingressKindHints.some((h) => h !== 'unknown');
  const requiresDynamicData =
    claimTypes.includes('realtime') || DATA_REQUIRED_HINT.test(text) || hasConcreteIngressHint;

  let datasetDependency: DatasetDependency;
  if (STATIC_ONLY_HINT.test(text) && !requiresDynamicData) {
    datasetDependency = 'none';
  } else if (requiresDynamicData) {
    datasetDependency = 'required';
  } else if (READ_ONLY_OPTIONAL_HINT.test(text)) {
    datasetDependency = 'optional';
  } else {
    datasetDependency = 'optional';
  }

  return {
    datasetDependency,
    ingressExpected: datasetDependency === 'required',
    ingressKindHints,
  };
}
