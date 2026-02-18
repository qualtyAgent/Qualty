import { applyRuntimeLaneCorrection } from '../../src/services/browser-agent/laneCorrection';
import { EMPTY_INVESTIGATION_STATS, EvidenceArtifact } from '../../src/services/browser-agent/types';

describe('applyRuntimeLaneCorrection', () => {
  test('adds api lane from observed http attempts and api-shaped evidence', () => {
    const evidence: EvidenceArtifact[] = [
      {
        type: 'negative',
        stage: 'negative',
        claim_fragment: 'api probe',
        location: 'https://example.com/api/repos',
        payload: 'http_request returned HTTP 404 for /api/repos',
        strength: 'medium',
      },
    ];

    const stats = { ...EMPTY_INVESTIGATION_STATS, httpRequestAttempts: 2 };
    const corrected = applyRuntimeLaneCorrection(['ui'], evidence, stats);
    expect(corrected.lanes.includes('api')).toBe(true);
    expect(corrected.added.includes('api')).toBe(true);
  });

  test('adds realtime lane from realtime observation stats and ensures ui lane', () => {
    const evidence: EvidenceArtifact[] = [
      {
        type: 'api',
        stage: 'real_output_observed',
        claim_fragment: 'live feed',
        location: 'https://example.com/live',
        payload: 'WebSocket stream delivered live activity events.',
        strength: 'strong',
      },
    ];
    const stats = {
      ...EMPTY_INVESTIGATION_STATS,
      realtimeObservationMs: 10_000,
      realtimeConnectionProbes: 1,
    };

    const corrected = applyRuntimeLaneCorrection(['api'], evidence, stats);
    expect(corrected.lanes.includes('realtime')).toBe(true);
    expect(corrected.lanes.includes('ui')).toBe(true);
  });

  test('does not add lanes without runtime signals', () => {
    const evidence: EvidenceArtifact[] = [
      {
        type: 'ui',
        stage: 'capability_detected',
        claim_fragment: 'dashboard panel',
        location: 'https://example.com/dashboard',
        payload: 'Dashboard rendered a static panel.',
        strength: 'weak',
      },
    ];
    const corrected = applyRuntimeLaneCorrection(['ui'], evidence, { ...EMPTY_INVESTIGATION_STATS });
    expect(corrected.lanes).toEqual(['ui']);
    expect(corrected.added.length).toBe(0);
  });

  test('does not add api lane from weak capability_detected api artifact alone', () => {
    const evidence: EvidenceArtifact[] = [
      {
        type: 'api',
        stage: 'capability_detected',
        claim_fragment: 'nav probe',
        location: 'https://example.com',
        payload: 'open_tab reached homepage with HTTP 200',
        strength: 'weak',
      },
    ];
    const corrected = applyRuntimeLaneCorrection(['ui'], evidence, { ...EMPTY_INVESTIGATION_STATS });
    expect(corrected.lanes.includes('api')).toBe(false);
    expect(corrected.added.includes('api')).toBe(false);
  });

  test('adds api lane from medium interaction_possible api evidence without http attempts', () => {
    const evidence: EvidenceArtifact[] = [
      {
        type: 'api',
        stage: 'interaction_possible',
        claim_fragment: 'api auth gate',
        location: 'https://example.com/api/private',
        payload: 'Endpoint exists but requires auth (401)',
        strength: 'medium',
      },
    ];
    const corrected = applyRuntimeLaneCorrection(['ui'], evidence, { ...EMPTY_INVESTIGATION_STATS });
    expect(corrected.lanes.includes('api')).toBe(true);
    expect(corrected.added.includes('api')).toBe(true);
  });

  test('does not add realtime lane from disconnected-only negative wording', () => {
    const evidence: EvidenceArtifact[] = [
      {
        type: 'negative',
        stage: 'negative',
        claim_fragment: 'live feed',
        location: 'https://example.com/live',
        payload: 'UI shows disconnected state and no websocket transport connected.',
        strength: 'medium',
      },
    ];
    const stats = {
      ...EMPTY_INVESTIGATION_STATS,
      realtimeObservationMs: 10_000,
      realtimeConnectionProbes: 1,
    };
    const corrected = applyRuntimeLaneCorrection(['ui'], evidence, stats);
    expect(corrected.lanes.includes('realtime')).toBe(false);
  });

  test('does not add realtime lane late without strong realtime proof', () => {
    const evidence: EvidenceArtifact[] = [
      {
        type: 'api',
        stage: 'real_output_observed',
        claim_fragment: 'live feed',
        location: 'https://example.com/live',
        payload: 'stream event observed',
        strength: 'medium',
      },
    ];
    const corrected = applyRuntimeLaneCorrection(['api'], evidence, { ...EMPTY_INVESTIGATION_STATS }, undefined, {
      remainingMs: 5_000,
    });
    expect(corrected.lanes.includes('realtime')).toBe(false);
  });

  test('adds realtime lane late when strong realtime proof already exists', () => {
    const evidence: EvidenceArtifact[] = [
      {
        type: 'api',
        stage: 'real_output_observed',
        claim_fragment: 'live feed',
        location: 'https://example.com/live',
        payload: 'WebSocket stream delivered live activity events.',
        strength: 'strong',
      },
    ];
    const corrected = applyRuntimeLaneCorrection(['api'], evidence, { ...EMPTY_INVESTIGATION_STATS }, undefined, {
      remainingMs: 5_000,
    });
    expect(corrected.lanes.includes('realtime')).toBe(true);
  });
});
