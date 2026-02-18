import { evaluateEvidenceGate } from '../../src/services/browser-agent/evidenceGate';
import { EvidenceArtifact, InvestigationStats } from '../../src/services/browser-agent/types';

const baseStats: InvestigationStats = {
  httpRequestAttempts: 0,
  uiExecutionAttempts: 0,
  realtimeObservationMs: 0,
  realtimeConnectionProbes: 0,
};

describe('evaluateEvidenceGate', () => {
  test('fails API lane when no http attempt and no api artifact', () => {
    const result = evaluateEvidenceGate(['api'], [], baseStats);
    expect(result.met).toBe(false);
    expect(result.unmetLanes.includes('api')).toBe(true);
  });

  test('passes API lane when requirements are met', () => {
    const evidence: EvidenceArtifact[] = [
      {
        type: 'api',
        claim_fragment: 'endpoint',
        location: 'https://example.com/api',
        payload: 'HTTP 200',
        strength: 'strong',
        stage: 'execution_succeeded',
      },
    ];
    const stats: InvestigationStats = { ...baseStats, httpRequestAttempts: 1 };
    const result = evaluateEvidenceGate(['api'], evidence, stats);
    expect(result.met).toBe(true);
  });

  test('passes immediately on strong negative proof', () => {
    const evidence: EvidenceArtifact[] = [
      {
        type: 'negative',
        claim_fragment: 'feature missing',
        location: 'https://example.com',
        payload: 'all candidates 404',
        strength: 'strong',
        stage: 'negative',
      },
    ];
    const result = evaluateEvidenceGate(['ui'], evidence, baseStats);
    expect(result.met).toBe(true);
  });

  test('does not satisfy UI lane with API-only execution evidence', () => {
    const evidence: EvidenceArtifact[] = [
      {
        type: 'api',
        claim_fragment: 'submit button',
        location: 'https://example.com/api/submit',
        payload: 'Backend returned 400 after submit',
        strength: 'medium',
        stage: 'execution_attempted',
      },
    ];
    const stats: InvestigationStats = { ...baseStats, uiExecutionAttempts: 1 };
    const result = evaluateEvidenceGate(['ui'], evidence, stats);
    expect(result.met).toBe(false);
    expect(result.unmetLanes.includes('ui')).toBe(true);
  });

  test('passes realtime lane on strong realtime proof even without full observation window', () => {
    const evidence: EvidenceArtifact[] = [
      {
        type: 'api',
        claim_fragment: 'live feed',
        location: 'https://example.com/live',
        payload: 'WebSocket stream delivered live activity events.',
        strength: 'strong',
        stage: 'real_output_observed',
      },
    ];
    const result = evaluateEvidenceGate(['realtime'], evidence, { ...baseStats });
    expect(result.met).toBe(true);
  });

  test('fails realtime lane when only medium realtime signal exists without observation coverage', () => {
    const evidence: EvidenceArtifact[] = [
      {
        type: 'api',
        claim_fragment: 'live feed',
        location: 'https://example.com/live',
        payload: 'stream event detected once',
        strength: 'medium',
        stage: 'execution_succeeded',
      },
    ];
    const result = evaluateEvidenceGate(['realtime'], evidence, { ...baseStats });
    expect(result.met).toBe(false);
    expect(result.unmetLanes.includes('realtime')).toBe(true);
  });
});
