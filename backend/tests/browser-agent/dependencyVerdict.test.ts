import {
  applyDependencyAwareVerdicts,
  ClaimDependencyContext,
} from '../../src/services/browser-agent/dependencyVerdict';
import { ClaimPlatform } from '../../src/types/claim';

describe('applyDependencyAwareVerdicts', () => {
  test('upgrades untestable repo claim to larp when shared ingress blockers are conclusive', () => {
    const contexts: ClaimDependencyContext[] = [
      {
        index: 0,
        claim: {
          claim: 'Live commit feed for AI agent activity',
          passCondition: 'Pass if live feed shows recent commits',
          platform: ClaimPlatform.Web,
          lanes: ['ui'],
        },
        claimTypes: ['realtime', 'ui'],
        result: {
          claim: 'Live commit feed for AI agent activity',
          status: 'larp',
          evidence:
            'Live/realtime UI remained disconnected with empty waiting state after observation; ' +
            'no websocket transport connected.',
          reasonCode: 'NEGATIVE_PROOF',
          confidence: 0.88,
        },
        reasonCode: 'NEGATIVE_PROOF',
        evidence: [
          {
            type: 'negative',
            stage: 'negative',
            claim_fragment: 'live feed',
            location: 'https://example.com/live',
            payload:
              'Live/realtime UI remained disconnected with empty waiting state after observation; ' +
              'no websocket transport connected.',
            strength: 'strong',
          },
        ],
      },
      {
        index: 1,
        claim: {
          claim: 'Repository browser with diff viewer',
          passCondition: 'Pass if clicking a commit shows line-by-line additions and deletions',
          platform: ClaimPlatform.Web,
          lanes: ['ui'],
        },
        claimTypes: ['ui'],
        result: {
          claim: 'Repository browser with diff viewer',
          status: 'untestable',
          evidence: 'No interactive elements (buttons, forms, or inputs) for this feature were found on the page.',
          reasonCode: 'INSUFFICIENT_EVIDENCE',
          confidence: 0.39,
        },
        reasonCode: 'INSUFFICIENT_EVIDENCE',
        evidence: [
          {
            type: 'negative',
            stage: 'negative',
            claim_fragment: 'repo browser',
            location: 'https://example.com/api/repos',
            payload: 'http_request returned 404 for https://example.com/api/repos',
            strength: 'medium',
          },
        ],
      },
      {
        index: 2,
        claim: {
          claim: 'Agent repository API with commit endpoint',
          passCondition: 'Pass if POST request to commit endpoint with valid token returns success',
          platform: ClaimPlatform.Web,
          lanes: ['ui'],
        },
        claimTypes: ['api'],
        result: {
          claim: 'Agent repository API with commit endpoint',
          status: 'larp',
          evidence: 'open_tab returned 404 for https://example.com/skill.md (docs endpoint missing)',
          reasonCode: 'NEGATIVE_PROOF',
          confidence: 0.9,
        },
        reasonCode: 'NEGATIVE_PROOF',
        evidence: [
          {
            type: 'negative',
            stage: 'negative',
            claim_fragment: 'docs entrypoint',
            location: 'https://example.com/skill.md',
            payload: 'open_tab returned 404 for https://example.com/skill.md (docs endpoint missing)',
            strength: 'strong',
          },
          {
            type: 'negative',
            stage: 'negative',
            claim_fragment: 'commit api',
            location: 'https://example.com/api/commit',
            payload: 'http_request returned 404 for https://example.com/api/commit',
            strength: 'medium',
          },
        ],
      },
    ];

    const adjusted = applyDependencyAwareVerdicts(contexts);
    expect(adjusted[1].result.status).toBe('larp');
    expect(adjusted[1].reasonCode).toBe('NEGATIVE_PROOF');
    expect(adjusted[1].result.evidence).toMatch(/Dependency graph/i);
  });

  test('does not upgrade when shared blockers are incomplete', () => {
    const contexts: ClaimDependencyContext[] = [
      {
        index: 0,
        claim: {
          claim: 'Docs claim',
          passCondition: 'Pass if docs page exists',
          platform: ClaimPlatform.Web,
          lanes: ['ui'],
        },
        claimTypes: ['ui'],
        result: {
          claim: 'Docs claim',
          status: 'larp',
          evidence: 'open_tab returned 404 for https://example.com/docs (docs endpoint missing)',
          reasonCode: 'NEGATIVE_PROOF',
          confidence: 0.84,
        },
        reasonCode: 'NEGATIVE_PROOF',
        evidence: [
          {
            type: 'negative',
            stage: 'negative',
            claim_fragment: 'docs',
            location: 'https://example.com/docs',
            payload: 'open_tab returned 404 for docs',
            strength: 'strong',
          },
        ],
      },
      {
        index: 1,
        claim: {
          claim: 'Repository browser with diff viewer',
          passCondition: 'Pass if clicking a commit shows line-by-line diff',
          platform: ClaimPlatform.Web,
          lanes: ['ui'],
        },
        claimTypes: ['ui'],
        result: {
          claim: 'Repository browser with diff viewer',
          status: 'untestable',
          evidence: 'No interactive elements (buttons, forms, or inputs) for this feature were found on the page.',
          reasonCode: 'INSUFFICIENT_EVIDENCE',
          confidence: 0.35,
        },
        reasonCode: 'INSUFFICIENT_EVIDENCE',
        evidence: [
          {
            type: 'negative',
            stage: 'interaction_possible',
            claim_fragment: 'repo browser',
            location: 'https://example.com/explore',
            payload: 'UI fallback could not find a safe input+action pair.',
            strength: 'medium',
          },
        ],
      },
    ];

    const adjusted = applyDependencyAwareVerdicts(contexts);
    expect(adjusted[1].result.status).toBe('untestable');
    expect(adjusted[1].reasonCode).toBe('INSUFFICIENT_EVIDENCE');
  });

  test('does not upgrade untestable claims with non-evidence reasons', () => {
    const contexts: ClaimDependencyContext[] = [
      {
        index: 0,
        claim: {
          claim: 'Agent API',
          passCondition: 'Pass if commit endpoint accepts token and returns success',
          platform: ClaimPlatform.Web,
          lanes: ['ui'],
        },
        claimTypes: ['api'],
        result: {
          claim: 'Agent API',
          status: 'larp',
          evidence: 'open_tab returned 404 for https://example.com/skill.md (docs endpoint missing)',
          reasonCode: 'NEGATIVE_PROOF',
          confidence: 0.9,
        },
        reasonCode: 'NEGATIVE_PROOF',
        evidence: [
          {
            type: 'negative',
            stage: 'negative',
            claim_fragment: 'docs',
            location: 'https://example.com/skill.md',
            payload: 'open_tab returned 404 for docs',
            strength: 'strong',
          },
          {
            type: 'negative',
            stage: 'negative',
            claim_fragment: 'api',
            location: 'https://example.com/api/commit',
            payload: 'http_request returned 404 for /api/commit',
            strength: 'medium',
          },
        ],
      },
      {
        index: 1,
        claim: {
          claim: 'Private dashboard',
          passCondition: 'Pass if dashboard shows private commit history after login',
          platform: ClaimPlatform.Web,
          lanes: ['ui'],
        },
        claimTypes: ['ui'],
        result: {
          claim: 'Private dashboard',
          status: 'untestable',
          evidence: "This feature requires a login that Qualty can't provide.",
          reasonCode: 'AUTH_REQUIRED',
          confidence: 0.64,
        },
        reasonCode: 'AUTH_REQUIRED',
        evidence: [
          {
            type: 'negative',
            stage: 'interaction_possible',
            claim_fragment: 'dashboard',
            location: 'https://example.com/dashboard',
            payload: 'auth wall detected',
            strength: 'medium',
          },
        ],
      },
    ];

    const adjusted = applyDependencyAwareVerdicts(contexts);
    expect(adjusted[1].result.status).toBe('untestable');
    expect(adjusted[1].reasonCode).toBe('AUTH_REQUIRED');
  });

  test('does not treat generic dashboard wording as a live-path requirement', () => {
    const contexts: ClaimDependencyContext[] = [
      {
        index: 0,
        claim: {
          claim: 'Live feed stream',
          passCondition: 'Pass if live feed streams commits',
          platform: ClaimPlatform.Web,
          lanes: ['ui'],
        },
        claimTypes: ['realtime', 'ui'],
        result: {
          claim: 'Live feed stream',
          status: 'larp',
          evidence:
            'Live/realtime UI remained disconnected with empty waiting state after observation; ' +
            'no websocket transport connected.',
          reasonCode: 'NEGATIVE_PROOF',
          confidence: 0.9,
        },
        reasonCode: 'NEGATIVE_PROOF',
        evidence: [
          {
            type: 'negative',
            stage: 'negative',
            claim_fragment: 'live feed',
            location: 'https://example.com/live',
            payload: 'no websocket transport connected',
            strength: 'strong',
          },
        ],
      },
      {
        index: 1,
        claim: {
          claim: 'Internal dashboard panel',
          passCondition: 'Pass if dashboard renders internal usage counters',
          platform: ClaimPlatform.Web,
          lanes: ['ui'],
        },
        claimTypes: ['ui'],
        result: {
          claim: 'Internal dashboard panel',
          status: 'untestable',
          evidence: 'No interactive elements (buttons, forms, or inputs) for this feature were found on the page.',
          reasonCode: 'INSUFFICIENT_EVIDENCE',
          confidence: 0.42,
        },
        reasonCode: 'INSUFFICIENT_EVIDENCE',
        evidence: [
          {
            type: 'negative',
            stage: 'interaction_possible',
            claim_fragment: 'dashboard panel',
            location: 'https://example.com/dashboard',
            payload: 'UI fallback could not find a safe input+action pair.',
            strength: 'medium',
          },
        ],
      },
      {
        index: 2,
        claim: {
          claim: 'API docs',
          passCondition: 'Pass if docs endpoint exists',
          platform: ClaimPlatform.Web,
          lanes: ['ui'],
        },
        claimTypes: ['api'],
        result: {
          claim: 'API docs',
          status: 'larp',
          evidence: 'open_tab returned 404 for https://example.com/skill.md (docs endpoint missing)',
          reasonCode: 'NEGATIVE_PROOF',
          confidence: 0.88,
        },
        reasonCode: 'NEGATIVE_PROOF',
        evidence: [
          {
            type: 'negative',
            stage: 'negative',
            claim_fragment: 'docs',
            location: 'https://example.com/skill.md',
            payload: 'open_tab returned 404 for docs',
            strength: 'strong',
          },
          {
            type: 'negative',
            stage: 'negative',
            claim_fragment: 'api',
            location: 'https://example.com/api/data',
            payload: 'all deterministic api candidates returned 404',
            strength: 'medium',
          },
        ],
      },
    ];

    const adjusted = applyDependencyAwareVerdicts(contexts);
    expect(adjusted[1].result.status).toBe('untestable');
    expect(adjusted[1].reasonCode).toBe('INSUFFICIENT_EVIDENCE');
  });

  test('does not upgrade optional read-only dashboard claim from empty-state dependency signals alone', () => {
    const contexts: ClaimDependencyContext[] = [
      {
        index: 0,
        claim: {
          claim: 'Commit API',
          passCondition: 'Pass if POST /api/commit returns success',
          platform: ClaimPlatform.Web,
          lanes: ['ui'],
        },
        claimTypes: ['api'],
        result: {
          claim: 'Commit API',
          status: 'larp',
          evidence: 'All deterministic API candidates returned 404 (negative proof).',
          reasonCode: 'NEGATIVE_PROOF',
          confidence: 0.89,
        },
        reasonCode: 'NEGATIVE_PROOF',
        evidence: [
          {
            type: 'negative',
            stage: 'negative',
            claim_fragment: 'commit api',
            location: 'https://example.com/api/commit',
            payload: 'All deterministic API candidates returned 404 (negative proof).',
            strength: 'strong',
          },
        ],
      },
      {
        index: 1,
        claim: {
          claim: 'Read-only analytics dashboard',
          passCondition: 'Pass if analytics dashboard renders overview widgets',
          platform: ClaimPlatform.Web,
          lanes: ['ui'],
        },
        claimTypes: ['ui'],
        result: {
          claim: 'Read-only analytics dashboard',
          status: 'untestable',
          evidence: 'Dashboard empty during run.',
          reasonCode: 'MISSING_PRECONDITION',
          confidence: 0.42,
        },
        reasonCode: 'MISSING_PRECONDITION',
        evidence: [
          {
            type: 'negative',
            stage: 'interaction_possible',
            claim_fragment: 'analytics dashboard',
            location: 'https://example.com/dashboard',
            payload: 'No results yet. Empty state shown.',
            strength: 'medium',
          },
        ],
      },
    ];

    const adjusted = applyDependencyAwareVerdicts(contexts);
    expect(adjusted[1].result.status).toBe('untestable');
    expect(adjusted[1].reasonCode).toBe('MISSING_PRECONDITION');
  });
});
