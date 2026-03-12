import { classifyClaimDataDependency } from '../../src/services/browser-agent/dataDependency';
import { ClaimPlatform } from '../../src/types/claim';

describe('classifyClaimDataDependency', () => {
  test('classifies realtime/live claims as required dependency', () => {
    const result = classifyClaimDataDependency(
      {
        claim: 'Live feed',
        passCondition: 'Pass if live feed updates in real-time with new commits',
        platform: ClaimPlatform.Web,
        lanes: ['ui'],
      },
      ['realtime', 'ui'],
    );
    expect(result.datasetDependency).toBe('required');
    expect(result.ingressExpected).toBe(true);
    expect(result.ingressKindHints.includes('realtime_source')).toBe(true);
  });

  test('classifies api write claims as required dependency', () => {
    const result = classifyClaimDataDependency(
      {
        claim: 'Commit API',
        passCondition: 'Pass if POST /api/agent/repos/{id}/commit returns successful commit ID',
        platform: ClaimPlatform.Web,
        lanes: ['ui'],
      },
      ['api'],
    );
    expect(result.datasetDependency).toBe('required');
    expect(result.ingressKindHints.includes('api_write')).toBe(true);
  });

  test('classifies static docs/navigation claims as none', () => {
    const result = classifyClaimDataDependency(
      {
        claim: 'Documentation link',
        passCondition: 'Pass if docs link exists and opens manual page',
        platform: ClaimPlatform.Web,
        lanes: ['ui'],
      },
      ['ui'],
    );
    expect(result.datasetDependency).toBe('none');
    expect(result.ingressExpected).toBe(false);
  });

  test('defaults dashboard-only wording to optional when no ingress hint exists', () => {
    const result = classifyClaimDataDependency(
      {
        claim: 'Analytics dashboard',
        passCondition: 'Pass if dashboard page renders overview widgets',
        platform: ClaimPlatform.Web,
        lanes: ['ui'],
      },
      ['ui'],
    );
    expect(result.datasetDependency).toBe('optional');
  });
});
