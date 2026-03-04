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

  test('"token" in crypto context does not trigger API lane', () => {
    const types = classifyClaimTypes({
      claim: 'Users can view token prices',
      passCondition: 'Token price chart loads with data',
    });
    expect(types.includes('api')).toBe(false);
    expect(types.includes('ui')).toBe(true);
  });

  test('"auth" in wallet context does not trigger API lane', () => {
    const types = classifyClaimTypes({
      claim: 'Auth required to access premium features',
      passCondition: 'Dashboard loads after wallet authentication',
    });
    expect(types.includes('api')).toBe(false);
  });

  test('launchpad claim gets wallet-transact + wallet-connect', () => {
    const types = classifyClaimTypes({
      claim: 'Token launchpad with configurable creator fee split',
      passCondition: 'User can launch a token with custom fee settings',
    });
    expect(types.includes('wallet-transact')).toBe(true);
    expect(types.includes('wallet-connect')).toBe(true);
  });

  test('deploy token claim gets wallet-transact', () => {
    const types = classifyClaimTypes({
      claim: 'Deploy token feature',
      passCondition: 'User can deploy token on-chain',
    });
    expect(types.includes('wallet-transact')).toBe(true);
    expect(types.includes('wallet-connect')).toBe(true);
  });

  test('generic "create" does NOT trigger wallet-transact', () => {
    const types = classifyClaimTypes({
      claim: 'Create an account',
      passCondition: 'Registration form works',
    });
    expect(types.includes('wallet-transact')).toBe(false);
    expect(types.includes('ui')).toBe(true);
  });

  test('token-gated claim gets wallet-transact (Fix #1)', () => {
    const types = classifyClaimTypes({
      claim: 'Token-gated AI briefing chat interface',
      passCondition: 'Wallet holding 50K+ VISION tokens unlocks AI chat',
    });
    expect(types.includes('wallet-transact')).toBe(true);
    expect(types.includes('wallet-connect')).toBe(true);
  });

  test('"unlock" in wallet context triggers wallet-transact (Fix #1)', () => {
    const types = classifyClaimTypes({
      claim: 'Premium dashboard unlock',
      passCondition: 'Holding tokens unlocks premium features',
    });
    expect(types.includes('wallet-transact')).toBe(true);
  });
});
