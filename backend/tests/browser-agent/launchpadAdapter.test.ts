import { launchpadAdapter } from '../../src/services/browser-agent/adapters/launchpadAdapter';
import { ExtractedClaim } from '../../src/services/browser-agent/types';

const launchClaim: ExtractedClaim = {
  claim: 'Users can launch tokens on pump.fun through this platform',
  passCondition: 'A token launch transaction is confirmed on-chain',
};

const swapClaim: ExtractedClaim = {
  claim: 'Users can swap SOL for any token',
  passCondition: 'A swap transaction succeeds',
};

describe('launchpadAdapter', () => {
  describe('matchesClaim', () => {
    test('matches claim text with "launch"', () => {
      expect(launchpadAdapter.matchesClaim(launchClaim)).toBe(true);
    });

    test('matches passCondition with "launch"', () => {
      const claim: ExtractedClaim = {
        claim: 'Token creation service',
        passCondition: 'Token appears after launch on the platform',
      };
      expect(launchpadAdapter.matchesClaim(claim)).toBe(true);
    });

    test('matches "deploy token" phrase', () => {
      const claim: ExtractedClaim = {
        claim: 'Deploy token in one click',
        passCondition: 'Token is live after deployment',
      };
      expect(launchpadAdapter.matchesClaim(claim)).toBe(true);
    });

    test('matches "create token" keyword', () => {
      const claim: ExtractedClaim = {
        claim: 'Anyone can create token on this platform',
        passCondition: 'Token is created and tradeable',
      };
      expect(launchpadAdapter.matchesClaim(claim)).toBe(true);
    });

    test('matches "launchpad" keyword', () => {
      const claim: ExtractedClaim = {
        claim: 'Fair launchpad for community tokens',
        passCondition: 'Tokens launch fairly',
      };
      expect(launchpadAdapter.matchesClaim(claim)).toBe(true);
    });

    test('does not match swap claims', () => {
      expect(launchpadAdapter.matchesClaim(swapClaim)).toBe(false);
    });

    test('does not match staking claims', () => {
      const claim: ExtractedClaim = {
        claim: 'LP staking dashboard for rewards',
        passCondition: 'Staked LP earns rewards',
      };
      expect(launchpadAdapter.matchesClaim(claim)).toBe(false);
    });

    test('does not match "deployer" (tightened regex)', () => {
      const claim: ExtractedClaim = {
        claim: 'Referral link generator for fee earnings',
        passCondition: "Credits 5% of referred deployer's creator fees to referrer wallet",
      };
      expect(launchpadAdapter.matchesClaim(claim)).toBe(false);
    });

    test('does not match "pump" in unrelated context', () => {
      const claim: ExtractedClaim = {
        claim: 'Token pump detection alerts',
        passCondition: 'Alerts fire when pump detected',
      };
      expect(launchpadAdapter.matchesClaim(claim)).toBe(false);
    });
  });

  describe('claimHints', () => {
    test('returns hints for launch claims', () => {
      const hints = launchpadAdapter.claimHints(launchClaim);
      expect(hints.length).toBeGreaterThan(0);
      expect(hints.some((h) => h.includes('verify_transaction'))).toBe(true);
    });

    test('returns empty hints for non-launch claims', () => {
      expect(launchpadAdapter.claimHints(swapClaim)).toEqual([]);
    });
  });

  describe('investigatorDirective', () => {
    test('returns protocol for launch claims', () => {
      const directive = launchpadAdapter.investigatorDirective(launchClaim);
      expect(directive).not.toBeNull();
      expect(directive).toContain('LAUNCHPAD VERIFICATION PROTOCOL');
      expect(directive).toContain('verify_transaction');
      expect(directive).toContain('connect_wallet');
    });

    test('returns null for non-launch claims', () => {
      expect(launchpadAdapter.investigatorDirective(swapClaim)).toBeNull();
    });
  });

  describe('requiredProofArtifacts', () => {
    test('requires on-chain confirmation for launch claims', () => {
      const proof = launchpadAdapter.requiredProofArtifacts(launchClaim);
      expect(proof).not.toBeNull();
      expect(proof!.length).toBe(1);
      expect(proof![0]).toContain('verify_transaction');
    });

    test('returns null for non-launch claims', () => {
      expect(launchpadAdapter.requiredProofArtifacts(swapClaim)).toBeNull();
    });
  });

  describe('deterministicProbes', () => {
    test('returns launch and create page probes', () => {
      const probes = launchpadAdapter.deterministicProbes('https://rooty.fun', launchClaim);
      expect(probes).toHaveLength(2);
      expect(probes[0].url).toBe('https://rooty.fun/launch');
      expect(probes[1].url).toBe('https://rooty.fun/create');
    });

    test('strips trailing slash from base URL', () => {
      const probes = launchpadAdapter.deterministicProbes('https://rooty.fun/', launchClaim);
      expect(probes[0].url).toBe('https://rooty.fun/launch');
    });
  });
});
