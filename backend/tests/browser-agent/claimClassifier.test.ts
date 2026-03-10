import { classifyClaimTypes, detectPlatformName } from '../../src/services/browser-agent/claimClassifier';
import { ClaimPlatform } from '../../src/types/claim';

describe('classifyClaimTypes', () => {
  // ---- LLM-provided platform classification ----

  test('claim with platform: "game_server" gets external-platform lane', () => {
    const types = classifyClaimTypes({
      claim: '1v1 duel arena with SOL wager system',
      passCondition: 'Pass if duel arena loads and wager system works',
      platform: ClaimPlatform.GameServer,
    });
    expect(types.includes('external-platform')).toBe(true);
  });

  test('claim with platform: "discord_bot" gets external-platform lane', () => {
    const types = classifyClaimTypes({
      claim: 'Price alert notifications',
      passCondition: 'Pass if bot sends alerts',
      platform: ClaimPlatform.DiscordBot,
    });
    expect(types.includes('external-platform')).toBe(true);
  });

  test('claim with platform: "web" does NOT get external-platform lane', () => {
    const types = classifyClaimTypes({
      claim: 'Token swap interface',
      passCondition: 'Pass if swap form returns a price quote',
      platform: ClaimPlatform.Web,
    });
    expect(types.includes('external-platform')).toBe(false);
  });

  test('claim without platform field falls back to keyword heuristics', () => {
    // No platform field — keyword "minecraft" triggers external-platform
    const withKeyword = classifyClaimTypes({
      claim: 'Minecraft server deposit command',
      passCondition: 'Pass if /deposit works in-game',
      platform: ClaimPlatform.Web,
    });
    expect(withKeyword.includes('external-platform')).toBe(true);

    // No keywords — no external-platform
    const withoutKeyword = classifyClaimTypes({
      claim: '1v1 duel arena with SOL wager system',
      passCondition: 'Pass if duel arena loads',
      platform: ClaimPlatform.Web,
    });
    expect(withoutKeyword.includes('external-platform')).toBe(false);
  });

  test('keyword external-platform detection still works alongside LLM platform', () => {
    // Even with platform: "web", keyword "discord bot" should add external-platform
    const types = classifyClaimTypes({
      claim: 'Discord bot moderation commands',
      passCondition: 'Pass if bot responds to commands',
      platform: ClaimPlatform.Web, // LLM got it wrong, but keyword catches it
    });
    expect(types.includes('external-platform')).toBe(true);
  });

  // ---- Existing keyword tests ----

  test('classifies API claims', () => {
    const types = classifyClaimTypes({
      claim: 'Public API exists',
      passCondition: 'GET /api/v1/repos returns JSON response',
      platform: ClaimPlatform.Web,
    });
    expect(types.includes('api')).toBe(true);
  });

  test('classifies realtime claims as realtime + ui', () => {
    const types = classifyClaimTypes({
      claim: 'Live feed updates in realtime',
      passCondition: 'WebSocket stream shows new events',
      platform: ClaimPlatform.Web,
    });
    expect([...types].sort()).toEqual(['realtime', 'ui'].sort());
  });

  test('defaults to ui when no strong hints', () => {
    const types = classifyClaimTypes({
      claim: 'Platform is usable',
      passCondition: 'User can navigate and complete workflow',
      platform: ClaimPlatform.Web,
    });
    expect(types).toEqual(['ui']);
  });

  test('does not classify generic ui wording as api', () => {
    const types = classifyClaimTypes({
      claim: 'Onboarding dashboard',
      passCondition: 'Pass if user can get started from dashboard and post a comment in UI',
      platform: ClaimPlatform.Web,
    });
    expect(types.includes('api')).toBe(false);
    expect(types.includes('ui')).toBe(true);
  });

  test('"token" in crypto context does not trigger API lane', () => {
    const types = classifyClaimTypes({
      claim: 'Users can view token prices',
      passCondition: 'Token price chart loads with data',
      platform: ClaimPlatform.Web,
    });
    expect(types.includes('api')).toBe(false);
    expect(types.includes('ui')).toBe(true);
  });

  test('"auth" in wallet context does not trigger API lane', () => {
    const types = classifyClaimTypes({
      claim: 'Auth required to access premium features',
      passCondition: 'Dashboard loads after wallet authentication',
      platform: ClaimPlatform.Web,
    });
    expect(types.includes('api')).toBe(false);
  });

  test('launchpad claim gets wallet-transact + wallet-connect', () => {
    const types = classifyClaimTypes({
      claim: 'Token launchpad with configurable creator fee split',
      passCondition: 'User can launch a token with custom fee settings',
      platform: ClaimPlatform.Web,
    });
    expect(types.includes('wallet-transact')).toBe(true);
    expect(types.includes('wallet-connect')).toBe(true);
  });

  test('deploy token claim gets wallet-transact', () => {
    const types = classifyClaimTypes({
      claim: 'Deploy token feature',
      passCondition: 'User can deploy token on-chain',
      platform: ClaimPlatform.Web,
    });
    expect(types.includes('wallet-transact')).toBe(true);
    expect(types.includes('wallet-connect')).toBe(true);
  });

  test('generic "create" does NOT trigger wallet-transact', () => {
    const types = classifyClaimTypes({
      claim: 'Create an account',
      passCondition: 'Registration form works',
      platform: ClaimPlatform.Web,
    });
    expect(types.includes('wallet-transact')).toBe(false);
    expect(types.includes('ui')).toBe(true);
  });

  test('token-gated claim gets wallet-transact (Fix #1)', () => {
    const types = classifyClaimTypes({
      claim: 'Token-gated AI briefing chat interface',
      passCondition: 'Wallet holding 50K+ VISION tokens unlocks AI chat',
      platform: ClaimPlatform.Web,
    });
    expect(types.includes('wallet-transact')).toBe(true);
    expect(types.includes('wallet-connect')).toBe(true);
  });

  test('"minting" gets wallet-transact (gerund form of mint)', () => {
    const types = classifyClaimTypes({
      claim: 'Molt domain minting with OpenClaw agent',
      passCondition: 'Pass if user can mint a domain',
      platform: ClaimPlatform.Web,
    });
    expect(types.includes('wallet-transact')).toBe(true);
    expect(types.includes('wallet-connect')).toBe(true);
  });

  test('"unlock" in wallet context triggers wallet-transact (Fix #1)', () => {
    const types = classifyClaimTypes({
      claim: 'Premium dashboard unlock',
      passCondition: 'Holding tokens unlocks premium features',
      platform: ClaimPlatform.Web,
    });
    expect(types.includes('wallet-transact')).toBe(true);
  });

  // ---- Code/doc override ----

  test('open-source claim with "repository" in passCondition strips wallet + ui lanes', () => {
    const types = classifyClaimTypes({
      claim: 'Open-source trading agent',
      passCondition: 'Pass if the GitHub repository contains executable scripts or source code',
      platform: ClaimPlatform.Web,
    });
    // Should NOT have wallet or ui lanes — should navigate to a repo via HTTP
    expect(types.includes('wallet-transact')).toBe(false);
    expect(types.includes('wallet-connect')).toBe(false);
    expect(types.includes('ui')).toBe(false);
    // Should have api lane (for HTTP/GitHub navigation)
    expect(types.includes('api')).toBe(true);
  });

  test('code review passCondition strips misleading lanes', () => {
    const types = classifyClaimTypes({
      claim: 'Audited smart contract with trade functionality',
      passCondition: 'Pass if code review shows verified source code on GitHub',
      platform: ClaimPlatform.Web,
    });
    expect(types.includes('wallet-transact')).toBe(false);
    expect(types.includes('wallet-connect')).toBe(false);
  });

  test('open-source in passCondition triggers override', () => {
    const types = classifyClaimTypes({
      claim: 'DeFi protocol with swap',
      passCondition: 'Pass if open-source codebase is publicly accessible',
      platform: ClaimPlatform.Web,
    });
    expect(types.includes('wallet-transact')).toBe(false);
    expect(types.includes('wallet-connect')).toBe(false);
  });

  test('code/doc override does NOT trigger on claim text alone', () => {
    // "repository" is in the claim text, NOT passCondition — should NOT trigger override
    const types = classifyClaimTypes({
      claim: 'Links to open-source repository',
      passCondition: 'Pass if swap interface loads with token pairs',
      platform: ClaimPlatform.Web,
    });
    // wallet-transact should still be present (from "swap" in passCondition)
    expect(types.includes('wallet-transact')).toBe(true);
  });

  test('code/doc override falls back to api when all lanes stripped', () => {
    const types = classifyClaimTypes({
      claim: 'Some generic tool',
      passCondition: 'Pass if GitHub repository is public',
      platform: ClaimPlatform.Web,
    });
    // No keyword lanes match except the ones stripped by override — should fall back to api
    expect(types.includes('api')).toBe(true);
    expect(types.length).toBeGreaterThanOrEqual(1);
  });
});

describe('detectPlatformName', () => {
  test('detects platform name from claim text keyword', () => {
    const name = detectPlatformName({
      claim: 'Minecraft server deposit command',
      passCondition: 'Pass if /deposit works in-game',
      platform: ClaimPlatform.Web,
    });
    expect(name).toBe('Minecraft (game server)');
  });

  test('does not bleed platform name from sibling claims', () => {
    const c2 = {
      claim: '1v1 duel arena with SOL wager system',
      passCondition: 'Pass if duel arena loads',
      platform: ClaimPlatform.Web,
    };

    // C2's own text has no platform keywords and platform is Web — returns generic fallback
    const name = detectPlatformName(c2);
    expect(name).toBe('an external platform');
  });

  test('falls back to LLM platform value when no keywords match', () => {
    const name = detectPlatformName({
      claim: '1v1 duel arena with SOL wager system',
      passCondition: 'Pass if duel arena loads',
      platform: ClaimPlatform.GameServer,
    });
    expect(name).toBe('a game server');
  });

  test('returns "an external platform" when nothing matches', () => {
    const name = detectPlatformName({
      claim: 'Some generic feature',
      passCondition: 'Pass if it works',
      platform: ClaimPlatform.Web,
    });
    expect(name).toBe('an external platform');
  });

  test('detects Discord bot from claim text', () => {
    const name = detectPlatformName({
      claim: 'Discord bot moderation commands',
      passCondition: 'Pass if bot responds',
      platform: ClaimPlatform.Web,
    });
    expect(name).toBe('a Discord bot');
  });

  test('detects Telegram bot from claim text', () => {
    const name = detectPlatformName({
      claim: 'Telegram bot trading alerts',
      passCondition: 'Pass if bot sends alerts',
      platform: ClaimPlatform.Web,
    });
    expect(name).toBe('a Telegram bot');
  });
});
