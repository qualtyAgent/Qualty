import { pickAdapterForClaim } from '../../src/services/browser-agent/adapters';
import { gitStyleAdapter } from '../../src/services/browser-agent/adapters/gitStyleAdapter';
import { launchpadAdapter } from '../../src/services/browser-agent/adapters/launchpadAdapter';
import { realtimeFeedAdapter } from '../../src/services/browser-agent/adapters/realtimeFeedAdapter';
import { tokenAuthApiAdapter } from '../../src/services/browser-agent/adapters/tokenAuthApiAdapter';
import { ExtractedClaim } from '../../src/services/browser-agent/types';

// ---- Test claims for each adapter domain ----

const launchClaim: ExtractedClaim = {
  claim: 'Pumpfun token launchpad with creator fee sharing',
  passCondition: 'Pass if deployed token appears on pumpfun with configurable creator fee split',
};

const gitClaim: ExtractedClaim = {
  claim: 'Open-source with public repository and commit history',
  passCondition: 'Pass if the repository has recent commits',
};

const realtimeClaim: ExtractedClaim = {
  claim: 'Live activity feed showing recent trades',
  passCondition: 'Pass if the feed updates with new trade data in realtime',
};

const apiAuthClaim: ExtractedClaim = {
  claim: 'REST API with OAuth token authentication',
  passCondition: 'Pass if the API returns data with valid bearer token',
};

const genericClaim: ExtractedClaim = {
  claim: 'Beautiful landing page with gradient design',
  passCondition: 'Pass if the landing page loads with visual styling',
};

const stakingClaim: ExtractedClaim = {
  claim: 'LP staking dashboard for creator fee rewards',
  passCondition: 'Pass if staked LP position displays accrued creator fee rewards',
};

describe('pickAdapterForClaim', () => {
  test('selects launchpad adapter for launch claims', () => {
    const adapter = pickAdapterForClaim(launchClaim);
    expect(adapter).not.toBeNull();
    expect(adapter!.id).toBe('launchpad');
  });

  test('selects git-style adapter for repository claims', () => {
    const adapter = pickAdapterForClaim(gitClaim);
    expect(adapter).not.toBeNull();
    expect(adapter!.id).toBe('git-style');
  });

  test('selects realtime-feed adapter for live feed claims', () => {
    const adapter = pickAdapterForClaim(realtimeClaim);
    expect(adapter).not.toBeNull();
    expect(adapter!.id).toBe('realtime-feed');
  });

  test('selects token-auth-api adapter for API auth claims', () => {
    const adapter = pickAdapterForClaim(apiAuthClaim);
    expect(adapter).not.toBeNull();
    expect(adapter!.id).toBe('token-auth-api');
  });

  test('returns null for generic claims with no domain keywords', () => {
    expect(pickAdapterForClaim(genericClaim)).toBeNull();
  });

  test('does NOT select launchpad for staking claim on same site', () => {
    // This is the key test: a launchpad site has a staking claim that
    // should NOT get the launchpad adapter. Per-claim matching prevents this.
    const adapter = pickAdapterForClaim(stakingClaim);
    // Staking claim has no launch/deploy/pump keywords
    expect(adapter?.id).not.toBe('launchpad');
  });

  test('picks highest confidence when multiple adapters match', () => {
    // "Launch token via API" matches both launchpad (0.85) and token-auth-api (0.7)
    const multiMatchClaim: ExtractedClaim = {
      claim: 'Launch token via API endpoint',
      passCondition: 'Token launch confirmed via API call',
    };
    const adapter = pickAdapterForClaim(multiMatchClaim);
    expect(adapter).not.toBeNull();
    expect(adapter!.id).toBe('launchpad');
    expect(adapter!.confidence).toBeGreaterThan(tokenAuthApiAdapter.confidence);
  });
});

describe('adapter matchesClaim consistency', () => {
  test('gitStyleAdapter matches repo keywords in passCondition', () => {
    const claim: ExtractedClaim = {
      claim: 'Active development on the project',
      passCondition: 'Pass if the public repository has recent commits',
    };
    expect(gitStyleAdapter.matchesClaim(claim)).toBe(true);
  });

  test('realtimeFeedAdapter matches stream keywords', () => {
    const claim: ExtractedClaim = {
      claim: 'Users can watch live stream of transactions',
      passCondition: 'Pass if the stream shows new transactions',
    };
    expect(realtimeFeedAdapter.matchesClaim(claim)).toBe(true);
  });

  test('tokenAuthApiAdapter matches bearer in passCondition', () => {
    const claim: ExtractedClaim = {
      claim: 'Protected endpoints for premium users',
      passCondition: 'Pass if endpoints require bearer token auth',
    };
    expect(tokenAuthApiAdapter.matchesClaim(claim)).toBe(true);
  });

  test('launchpadAdapter matches "deploy token" phrase', () => {
    const claim: ExtractedClaim = {
      claim: 'Users can deploy token on this platform',
      passCondition: 'Token is live after launch',
    };
    expect(launchpadAdapter.matchesClaim(claim)).toBe(true);
  });
});
