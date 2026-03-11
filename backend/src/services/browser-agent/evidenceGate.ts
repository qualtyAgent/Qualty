// ============================================
// evidenceGate.ts — Deterministic minimum evidence gates
// ============================================
// Prevents weak/zero-evidence Judge calls by requiring lane-specific
// minimum attempts before verdicting.

import { ClaimLane } from '../../types/claim';
import { ClaimReasonCode } from '../../types/verification';
import { REALTIME_GATE_MIN_OBSERVATION_MS } from './config';
import { EvidenceArtifact, InvestigationStats } from './types';

export interface EvidenceGateResult {
  met: boolean;
  unmetLanes: ClaimLane[];
  unmetRules: string[];
  reasonCode: ClaimReasonCode | null;
}

export function evaluateEvidenceGate(
  claimTypes: ClaimLane[],
  evidence: EvidenceArtifact[],
  stats: InvestigationStats,
): EvidenceGateResult {
  const hasStrongNegativeProof = evidence.some((e) => e.type === 'negative' && e.strength === 'strong');
  if (hasStrongNegativeProof) {
    return { met: true, unmetLanes: [], unmetRules: [], reasonCode: null };
  }

  const unmetLanes: ClaimLane[] = [];
  const unmetRules: string[] = [];

  if (claimTypes.includes('api')) {
    const hasApiArtifact = evidence.some((e) => e.type === 'api');
    if (stats.httpRequestAttempts < 1 || !hasApiArtifact) {
      unmetLanes.push('api');
      unmetRules.push('API lane requires >=1 http_request attempt and >=1 API evidence artifact');
    }
  }

  if (claimTypes.includes('ui')) {
    // Accept both ui and negative artifacts — terminal state evidence (all items rented,
    // sold out, etc.) may be reported as type="negative" but still represents a genuine
    // execution attempt that the Judge should evaluate.
    const hasExecutionArtifact = evidence.some(
      (e) =>
        (e.type === 'ui' || e.type === 'negative') &&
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
    // Sufficient observation time: the investigator waited long enough to observe
    // whether data changes over time (e.g. snapshot diff approach).
    const hasObservationTime = stats.realtimeObservationMs >= REALTIME_GATE_MIN_OBSERVATION_MS;
    // Connection probe: the investigator actively checked for WebSocket/SSE
    // connections (e.g. run_javascript checking performance.getEntriesByType).
    // Previously this was AND-ed with observation time, which meant 5 WS probes
    // on their own couldn't pass the gate — you also needed 10s of observation.
    const hasConnectionProbe = stats.realtimeConnectionProbes >= 1;

    // Gate passes if ANY of these conditions is met (OR logic).
    // Each condition independently proves the investigator attempted realtime
    // verification — requiring multiple is too strict for investigators that
    // focus on one approach (e.g. probing for WS connections without a timed wait).
    const passesRealtimeGate = hasStrongRealtimeProof || hasObservationTime || hasConnectionProbe || hasRealtimeSignal;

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
