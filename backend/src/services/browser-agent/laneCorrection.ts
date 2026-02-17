// ============================================
// laneCorrection.ts — Runtime claim-lane correction from observed signals
// ============================================
// Initial claim classification is text-based. During execution, we can
// discover better lane signals from real evidence (HTTP probes, transport,
// execution attempts). This module expands lanes conservatively.

import { REALTIME_GATE_MIN_OBSERVATION_MS } from './config';
import { ClaimType, EvidenceArtifact, InvestigationStats } from './types';
import { PageMonitors } from './utils/pageMonitors';

export interface LaneCorrectionResult {
  lanes: ClaimType[];
  added: ClaimType[];
  signals: string[];
}

const REALTIME_SIGNAL_HINT = /websocket|eventsource|sse|stream|subscribe|poll/i;

function isMeaningfulApiEvidence(evidence: EvidenceArtifact): boolean {
  if (evidence.type !== 'api') return false;
  if (
    evidence.stage === 'execution_attempted' ||
    evidence.stage === 'execution_succeeded' ||
    evidence.stage === 'real_output_observed'
  ) {
    return true;
  }
  return (
    evidence.stage === 'interaction_possible' && (evidence.strength === 'medium' || evidence.strength === 'strong')
  );
}

function hasApiSignals(evidence: EvidenceArtifact[], stats: InvestigationStats): boolean {
  if (stats.httpRequestAttempts > 0) return true;
  return evidence.some(isMeaningfulApiEvidence);
}

function hasRealtimeSignals(evidence: EvidenceArtifact[], stats: InvestigationStats, monitors?: PageMonitors): boolean {
  if (monitors?.network.hasWebSocket()) return true;
  const hasRealtimeProbeCoverage =
    stats.realtimeObservationMs >= REALTIME_GATE_MIN_OBSERVATION_MS && stats.realtimeConnectionProbes >= 1;
  const hasRealtimePositiveEvidence = evidence.some((e) => {
    if (e.type === 'negative') return false;
    if (e.stage !== 'execution_succeeded' && e.stage !== 'real_output_observed') return false;
    return REALTIME_SIGNAL_HINT.test(`${e.location} ${e.payload}`);
  });
  if (hasRealtimeProbeCoverage && hasRealtimePositiveEvidence) return true;
  return hasRealtimePositiveEvidence;
}

function hasStrongRealtimeProof(evidence: EvidenceArtifact[], monitors?: PageMonitors): boolean {
  if (monitors?.network.hasWebSocket()) return true;
  return evidence.some(
    (e) =>
      e.type !== 'negative' &&
      e.strength === 'strong' &&
      (e.stage === 'execution_succeeded' || e.stage === 'real_output_observed') &&
      REALTIME_SIGNAL_HINT.test(`${e.location} ${e.payload}`),
  );
}

function hasUiSignals(evidence: EvidenceArtifact[], stats: InvestigationStats): boolean {
  if (stats.uiExecutionAttempts > 0) return true;
  return evidence.some(
    (e) =>
      e.type === 'ui' ||
      e.stage === 'execution_attempted' ||
      e.stage === 'execution_succeeded' ||
      e.stage === 'real_output_observed',
  );
}

export function applyRuntimeLaneCorrection(
  currentLanes: ClaimType[],
  evidence: EvidenceArtifact[],
  stats: InvestigationStats,
  monitors?: PageMonitors,
  options?: { remainingMs?: number; realtimeMinObservationMs?: number },
): LaneCorrectionResult {
  const lanes = new Set<ClaimType>(currentLanes);
  const added: ClaimType[] = [];
  const signals: string[] = [];
  const realtimeMinObservationMs = options?.realtimeMinObservationMs ?? REALTIME_GATE_MIN_OBSERVATION_MS;
  const remainingMs = options?.remainingMs;

  const api = hasApiSignals(evidence, stats);
  const realtime = hasRealtimeSignals(evidence, stats, monitors);
  const strongRealtimeProof = hasStrongRealtimeProof(evidence, monitors);
  const hasTimeForRealtimeLane = remainingMs == null || remainingMs >= realtimeMinObservationMs;
  const ui = hasUiSignals(evidence, stats);

  if (api && !lanes.has('api')) {
    lanes.add('api');
    added.push('api');
    signals.push('observed API probes/evidence');
  }

  if (realtime && !lanes.has('realtime')) {
    if (strongRealtimeProof || hasTimeForRealtimeLane) {
      lanes.add('realtime');
      added.push('realtime');
      signals.push('observed realtime transport/feed signals');
    } else {
      signals.push(
        `skipped realtime lane expansion: remaining ${remainingMs}ms < required ${realtimeMinObservationMs}ms`,
      );
    }
  }

  // Realtime lane implies UI interaction checks as well.
  if ((ui || lanes.has('realtime')) && !lanes.has('ui')) {
    lanes.add('ui');
    added.push('ui');
    signals.push('observed UI execution/capability signals');
  }

  if (lanes.size === 0) {
    lanes.add('ui');
    added.push('ui');
    signals.push('fallback default');
  }

  return {
    lanes: [...lanes],
    added,
    signals,
  };
}
