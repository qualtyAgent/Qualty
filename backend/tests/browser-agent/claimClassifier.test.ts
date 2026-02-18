import { classifyClaimTypes } from '../../src/services/browser-agent/claimClassifier';

describe('classifyClaimTypes', () => {
  test('classifies API claims', () => {
    const types = classifyClaimTypes({
      claim: 'Public API exists',
      passCondition: 'GET /api/v1/repos returns JSON response',
    });
    expect(types.includes('api')).toBe(true);
  });

  test('classifies realtime claims as realtime + ui', () => {
    const types = classifyClaimTypes({
      claim: 'Live feed updates in realtime',
      passCondition: 'WebSocket stream shows new events',
    });
    expect([...types].sort()).toEqual(['realtime', 'ui'].sort());
  });

  test('defaults to ui when no strong hints', () => {
    const types = classifyClaimTypes({
      claim: 'Platform is usable',
      passCondition: 'User can navigate and complete workflow',
    });
    expect(types).toEqual(['ui']);
  });

  test('does not classify generic ui wording as api', () => {
    const types = classifyClaimTypes({
      claim: 'Onboarding dashboard',
      passCondition: 'Pass if user can get started from dashboard and post a comment in UI',
    });
    expect(types.includes('api')).toBe(false);
    expect(types.includes('ui')).toBe(true);
  });
});
