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
    // Medium evidence with a realtime keyword in a non-success stage doesn't meet any tier
    const evidence: EvidenceArtifact[] = [
      {
        type: 'api',
        claim_fragment: 'live feed',
        location: 'https://example.com/live',
        payload: 'stream event detected once',
        strength: 'medium',
        stage: 'interaction_possible',
      },
    ];
    const result = evaluateEvidenceGate(['realtime'], evidence, { ...baseStats });
    expect(result.met).toBe(false);
    expect(result.unmetLanes.includes('realtime')).toBe(true);
  });

  test('passes realtime lane on sufficient observation time + connection probe (OR logic)', () => {
    // No realtime evidence artifacts at all, but observation + probe thresholds met
    const stats: InvestigationStats = {
      ...baseStats,
      realtimeObservationMs: 31_000, // > 30s default threshold
      realtimeConnectionProbes: 1,
    };
    const result = evaluateEvidenceGate(['realtime'], [], stats);
    expect(result.met).toBe(true);
  });

  test('passes realtime lane on medium realtime signal alone (OR logic)', () => {
    // No observation time, no probes — but a realtime signal exists in evidence.
    // This covers investigators that prove the feature via API probing (e.g. hitting
    // a live database endpoint that returns realtime status data).
    const evidence: EvidenceArtifact[] = [
      {
        type: 'api',
        claim_fragment: 'realtime status',
        location: 'https://example.com/api/status',
        payload: 'Endpoint returns live data with websocket subscription URL',
        strength: 'medium',
        stage: 'execution_succeeded',
      },
    ];
    const result = evaluateEvidenceGate(['realtime'], evidence, { ...baseStats });
    expect(result.met).toBe(true);
  });

  test('passes realtime lane on connection probes alone without observation time (OR logic)', () => {
    // The candor.codes scenario: investigator ran 5 WebSocket probes via run_javascript
    // but never used a timed wait (realtimeObservationMs=0). Previously failed because
    // probes were AND-ed with observation time inside hasSufficientObservation.
    const stats: InvestigationStats = {
      ...baseStats,
      realtimeConnectionProbes: 5,
      realtimeObservationMs: 0,
    };
    const result = evaluateEvidenceGate(['realtime'], [], stats);
    expect(result.met).toBe(true);
  });

  test('passes realtime lane on observation time alone without connection probes (OR logic)', () => {
    // Investigator observed the feed for 15s (snapshot diff approach) but never
    // ran a WebSocket probe. Previously failed because observation time was AND-ed
    // with probes inside hasSufficientObservation.
    const stats: InvestigationStats = {
      ...baseStats,
      realtimeObservationMs: 31_000,
      realtimeConnectionProbes: 0,
    };
    const result = evaluateEvidenceGate(['realtime'], [], stats);
    expect(result.met).toBe(true);
  });

  test('fails realtime lane when no condition is met', () => {
    // No strong proof, no observation+probes, no realtime signal
    const evidence: EvidenceArtifact[] = [
      {
        type: 'ui',
        claim_fragment: 'live feed',
        location: 'https://example.com',
        payload: 'Found a "Live" label on the page',
        strength: 'weak',
        stage: 'capability_detected',
      },
    ];
    const result = evaluateEvidenceGate(['realtime'], evidence, { ...baseStats });
    expect(result.met).toBe(false);
    expect(result.unmetLanes.includes('realtime')).toBe(true);
  });
});
