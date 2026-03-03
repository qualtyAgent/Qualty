import { pickAdapterForClaim } from '../../src/services/browser-agent/adapters';
import { launchpadAdapter } from '../../src/services/browser-agent/adapters/launchpadAdapter';
import { realtimeFeedAdapter } from '../../src/services/browser-agent/adapters/realtimeFeedAdapter';
import { tokenAuthApiAdapter } from '../../src/services/browser-agent/adapters/tokenAuthApiAdapter';
import { ExtractedClaim } from '../../src/services/browser-agent/types';

// ---- Test claims for each adapter domain ----

const launchClaim: ExtractedClaim = {
  claim: 'Pumpfun token launchpad with creator fee sharing',
  passCondition: 'Pass if deployed token appears on pumpfun with configurable creator fee split',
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

  test('realtimeFeedAdapter does NOT match "live" + API/database context', () => {
    // "Live x402 endpoint verification database" — "live" means "operational,"
    // not "streaming data." The token-auth API adapter should handle this.
    const claim: ExtractedClaim = {
      claim: 'Live x402 endpoint verification database',
      passCondition: 'Pass if database page loads and displays table of x402 endpoints with status indicators',
    };
    expect(realtimeFeedAdapter.matchesClaim(claim)).toBe(false);
  });

  test('tokenAuthApiAdapter matches endpoint/database keywords', () => {
    const claim: ExtractedClaim = {
      claim: 'Live x402 endpoint verification database',
      passCondition: 'Pass if database page loads and displays table of x402 endpoints with status indicators',
    };
    expect(tokenAuthApiAdapter.matchesClaim(claim)).toBe(true);
  });

  test('pickAdapterForClaim selects token-auth-api for "live endpoint database"', () => {
    const claim: ExtractedClaim = {
      claim: 'Live x402 endpoint verification database',
      passCondition: 'Pass if database page loads and displays table of x402 endpoints with status indicators',
    };
    const adapter = pickAdapterForClaim(claim);
    expect(adapter).not.toBeNull();
    expect(adapter!.id).toBe('token-auth-api');
  });

  test('realtimeFeedAdapter still matches "live" + non-API context', () => {
    // "Live trading feed" has "live" + "feed" — "feed" is a standalone realtime
    // keyword, so the adapter should still match even with the API exclusion.
    const claim: ExtractedClaim = {
      claim: 'Live trading feed',
      passCondition: 'Pass if the feed updates with new trades',
    };
    expect(realtimeFeedAdapter.matchesClaim(claim)).toBe(true);
  });

  test('realtimeFeedAdapter matches "live" alone when no API context', () => {
    // "Live price ticker" — "live" is the only realtime keyword and there are
    // no API/database signals, so it should still match.
    const claim: ExtractedClaim = {
      claim: 'Live price ticker on homepage',
      passCondition: 'Pass if ticker shows updating prices',
    };
    expect(realtimeFeedAdapter.matchesClaim(claim)).toBe(true);
  });
});
