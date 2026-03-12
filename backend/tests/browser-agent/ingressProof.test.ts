import { ClaimDataDependency } from '../../src/services/browser-agent/dataDependency';
import { evaluateIngressProof } from '../../src/services/browser-agent/ingressProof';
import { PreflightReport } from '../../src/services/browser-agent/types';
import { ClaimPlatform } from '../../src/types/claim';

const preflight: PreflightReport = {
  techSignals: ['React'],
  navLinks: ['/explore', '/live'],
  footerLinks: [],
  knownEndpoints: [],
  authHints: [],
  cloudflare: false,
};

const requiredDependency: ClaimDataDependency = {
  datasetDependency: 'required',
  ingressExpected: true,
  ingressKindHints: ['api_write'],
};

const realtimeRequiredDependency: ClaimDataDependency = {
  datasetDependency: 'required',
  ingressExpected: true,
  ingressKindHints: ['realtime_source'],
};

describe('evaluateIngressProof', () => {
  test('marks producer path unavailable for required-empty case without broken proof', () => {
    const state = evaluateIngressProof({
      claim: {
        claim: 'Diff viewer',
        passCondition: 'Pass if commit diff is shown',
        platform: ClaimPlatform.Web,
        lanes: ['ui'],
      },
      claimTypes: ['ui'],
      dataDependency: requiredDependency,
      evidence: [
        {
          type: 'negative',
          stage: 'negative',
          claim_fragment: 'Diff viewer',
          location: 'https://example.com/explore',
          payload: 'No repositories yet. Empty state shown.',
          strength: 'medium',
        },
      ],
      preflight,
      stats: {
        httpRequestAttempts: 0,
        uiExecutionAttempts: 0,
        realtimeObservationMs: 0,
        realtimeConnectionProbes: 0,
      },
    });

    expect(state.producerPathBroken).toBe(false);
    expect(state.producerPathUnavailable).toBe(true);
  });

  test('marks producer path broken for repeated api 404 negatives', () => {
    const state = evaluateIngressProof({
      claim: {
        claim: 'Commit API',
        passCondition: 'Pass if POST commit endpoint returns success',
        platform: ClaimPlatform.Web,
        lanes: ['ui'],
      },
      claimTypes: ['api'],
      dataDependency: requiredDependency,
      evidence: [
        {
          type: 'negative',
          stage: 'negative',
          claim_fragment: 'Commit API',
          location: 'https://example.com/api/commit',
          payload: 'http_request returned 404 for https://example.com/api/commit',
          strength: 'medium',
        },
        {
          type: 'negative',
          stage: 'negative',
          claim_fragment: 'Commit API',
          location: 'https://example.com/api/repos/abc/commit',
          payload: 'http_request returned 404 for https://example.com/api/repos/abc/commit',
          strength: 'medium',
        },
      ],
      preflight,
      stats: {
        httpRequestAttempts: 2,
        uiExecutionAttempts: 0,
        realtimeObservationMs: 0,
        realtimeConnectionProbes: 0,
      },
    });

    expect(state.producerPathBroken).toBe(true);
    expect(state.producerPathUnavailable).toBe(false);
  });

  test('marks producer path blocked by auth when 401/403 evidence exists', () => {
    const state = evaluateIngressProof({
      claim: {
        claim: 'Private API',
        passCondition: 'Pass if private endpoint works with token',
        platform: ClaimPlatform.Web,
        lanes: ['ui'],
      },
      claimTypes: ['api'],
      dataDependency: requiredDependency,
      evidence: [
        {
          type: 'api',
          stage: 'interaction_possible',
          claim_fragment: 'Private API',
          location: 'https://example.com/api/private',
          payload: 'Endpoint exists but requires auth (401)',
          strength: 'medium',
        },
      ],
      preflight,
      stats: {
        httpRequestAttempts: 1,
        uiExecutionAttempts: 0,
        realtimeObservationMs: 0,
        realtimeConnectionProbes: 0,
      },
    });

    expect(state.producerPathBlockedByAuth).toBe(true);
    expect(state.producerPathBroken).toBe(false);
  });

  test('marks producer path broken when advertised docs entrypoint is 404 and no producer path exists', () => {
    const docsPreflight: PreflightReport = {
      ...preflight,
      navLinks: ['/explore', '/live', '/skill.md'],
    };

    const state = evaluateIngressProof({
      claim: {
        claim: 'Agent API for creating repos and commits',
        passCondition: 'Pass if POST returns repo id',
        platform: ClaimPlatform.Web,
        lanes: ['ui'],
      },
      claimTypes: ['api'],
      dataDependency: requiredDependency,
      evidence: [
        {
          type: 'negative',
          stage: 'negative',
          claim_fragment: 'API docs',
          location: 'https://example.com/skill.md',
          payload: 'open_tab returned 404 for https://example.com/skill.md (docs endpoint missing)',
          strength: 'medium',
        },
        {
          type: 'negative',
          stage: 'interaction_possible',
          claim_fragment: 'Agent API',
          location: 'https://example.com/dashboard',
          payload:
            'UI fallback found no safe input+action pair. Dashboard appears empty ("No commits yet"), ' +
            'so the required interaction flow cannot be executed.',
          strength: 'medium',
        },
      ],
      preflight: docsPreflight,
      stats: {
        httpRequestAttempts: 0,
        uiExecutionAttempts: 0,
        realtimeObservationMs: 0,
        realtimeConnectionProbes: 0,
      },
    });

    expect(state.producerPathBroken).toBe(true);
    expect(state.producerPathUnavailable).toBe(false);
  });

  test('does not mark producer path broken from docs 404 alone when docs entrypoint is not advertised', () => {
    const state = evaluateIngressProof({
      claim: {
        claim: 'Agent API for creating repos and commits',
        passCondition: 'Pass if POST returns repo id',
        platform: ClaimPlatform.Web,
        lanes: ['ui'],
      },
      claimTypes: ['api'],
      dataDependency: requiredDependency,
      evidence: [
        {
          type: 'negative',
          stage: 'negative',
          claim_fragment: 'API docs',
          location: 'https://example.com/skill.md',
          payload: 'open_tab returned 404 for https://example.com/skill.md (docs endpoint missing)',
          strength: 'medium',
        },
        {
          type: 'negative',
          stage: 'interaction_possible',
          claim_fragment: 'Agent API',
          location: 'https://example.com/dashboard',
          payload:
            'UI fallback found no safe input+action pair. Dashboard appears empty ("No commits yet"), ' +
            'so the required interaction flow cannot be executed.',
          strength: 'medium',
        },
      ],
      preflight,
      stats: {
        httpRequestAttempts: 0,
        uiExecutionAttempts: 0,
        realtimeObservationMs: 0,
        realtimeConnectionProbes: 0,
      },
    });

    expect(state.producerPathBroken).toBe(false);
    expect(state.producerPathUnavailable).toBe(true);
  });

  test('does not mark producer path found from probe attempt counts alone', () => {
    const state = evaluateIngressProof({
      claim: {
        claim: 'Live feed',
        passCondition: 'Pass if live activity appears in feed',
        platform: ClaimPlatform.Web,
        lanes: ['ui'],
      },
      claimTypes: ['realtime', 'ui'],
      dataDependency: realtimeRequiredDependency,
      evidence: [
        {
          type: 'negative',
          stage: 'interaction_possible',
          claim_fragment: 'Live feed',
          location: 'https://example.com/live',
          payload: 'Realtime fallback observed no live signals after 10 seconds. No recent activity.',
          strength: 'medium',
        },
      ],
      preflight,
      stats: {
        httpRequestAttempts: 0,
        uiExecutionAttempts: 0,
        realtimeObservationMs: 10_000,
        realtimeConnectionProbes: 1,
      },
    });

    expect(state.producerPathFound).toBe(false);
  });
});
