// ============================================
// evidenceGate.ts — Deterministic minimum evidence gates
// ============================================
// Prevents weak/zero-evidence Judge calls by requiring lane-specific
// minimum attempts before verdicting.

import { ClaimReasonCode } from '../../types/verification';
import { REALTIME_GATE_MIN_OBSERVATION_MS } from './config';
import { ClaimType, EvidenceArtifact, InvestigationStats } from './types';

export interface EvidenceGateResult {
  met: boolean;
  unmetLanes: ClaimType[];
  unmetRules: string[];
  reasonCode: ClaimReasonCode | null;
}

export function evaluateEvidenceGate(
  claimTypes: ClaimType[],
  evidence: EvidenceArtifact[],
  stats: InvestigationStats,
): EvidenceGateResult {
  const hasStrongNegativeProof = evidence.some((e) => e.type === 'negative' && e.strength === 'strong');
  if (hasStrongNegativeProof) {
    return { met: true, unmetLanes: [], unmetRules: [], reasonCode: null };
  }

  const unmetLanes: ClaimType[] = [];
  const unmetRules: string[] = [];

  if (claimTypes.includes('api')) {
    const hasApiArtifact = evidence.some((e) => e.type === 'api');
    if (stats.httpRequestAttempts < 1 || !hasApiArtifact) {
      unmetLanes.push('api');
      unmetRules.push('API lane requires >=1 http_request attempt and >=1 API evidence artifact');
    }
  }

  if (claimTypes.includes('ui')) {
    const hasExecutionArtifact = evidence.some(
      (e) =>
        e.type === 'ui' &&
        (e.stage === 'execution_attempted' || e.stage === 'execution_succeeded' || e.stage === 'real_output_observed'),
    );
    if (stats.uiExecutionAttempts < 1 || !hasExecutionArtifact) {
      unmetLanes.push('ui');
      unmetRules.push('UI lane requires >=1 execution attempt artifact');
    }
  }

  if (claimTypes.includes('realtime')) {
    // Strong realtime proof: strong evidence from a successful execution with a realtime keyword
    const hasStrongRealtimeProof = evidence.some(
      (e) =>
        e.type !== 'negative' &&
        e.strength === 'strong' &&
        (e.stage === 'execution_succeeded' || e.stage === 'real_output_observed') &&
        /websocket|eventsource|sse|stream|subscribe|poll/i.test(e.payload),
    );
    // Weaker realtime signal: any non-negative evidence mentioning realtime keywords
    const hasRealtimeSignal = evidence.some(
      (e) =>
        e.type !== 'negative' &&
        (e.stage === 'execution_succeeded' || e.stage === 'real_output_observed') &&
        /websocket|eventsource|sse|stream|subscribe|poll/i.test(e.payload),
    );
    // Sufficient observation: enough time spent AND at least one connection probe
    const hasSufficientObservation =
      stats.realtimeObservationMs >= REALTIME_GATE_MIN_OBSERVATION_MS && stats.realtimeConnectionProbes >= 1;

    // Gate passes if ANY of these conditions is met (OR logic).
    // Previously required ALL conditions (AND logic), which was too strict —
    // investigators that proved the feature via API probing would fail the gate
    // because they never ran a WebSocket probe or timed observation.
    const passesRealtimeGate = hasStrongRealtimeProof || hasSufficientObservation || hasRealtimeSignal;

    if (!passesRealtimeGate) {
      unmetLanes.push('realtime');
      unmetRules.push(
        `Realtime lane requires >=${Math.round(REALTIME_GATE_MIN_OBSERVATION_MS / 1000)}s observation ` +
          'OR >=1 connection probe OR realtime signal in evidence',
      );
    }
  }

  if (unmetLanes.length === 0) {
    return { met: true, unmetLanes: [], unmetRules: [], reasonCode: null };
  }

  return {
    met: false,
    unmetLanes,
    unmetRules,
    reasonCode: 'INSUFFICIENT_EVIDENCE',
  };
}

export function hasMediumOrStrongEvidenceDelta(before: EvidenceArtifact[], after: EvidenceArtifact[]): boolean {
  if (after.length <= before.length) return false;
  return after.slice(before.length).some((e) => e.strength === 'medium' || e.strength === 'strong');
}
