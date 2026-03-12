import { classifyClaimTypes, detectPlatformName } from '../../src/services/browser-agent/claimClassifier';
import { ClaimPlatform } from '../../src/types/claim';

describe('classifyClaimTypes', () => {
  // ---- LLM-provided lanes (early return path) ----

  test('returns LLM lanes directly when present', () => {
    const types = classifyClaimTypes({
      claim: 'Token swap interface',
      passCondition: 'Pass if swap form returns a price quote',
      platform: ClaimPlatform.Web,
      lanes: ['wallet-transact', 'wallet-connect', 'ui'],
    });
    // Should return LLM lanes as-is, not keyword-based classification
    expect([...types].sort()).toEqual(['ui', 'wallet-connect', 'wallet-transact']);
  });

  test('LLM lanes override keyword heuristics', () => {
    // Claim text has "API" keyword, but LLM classified as ui-only
    const types = classifyClaimTypes({
      claim: 'Public API exists',
      passCondition: 'GET /api/v1/repos returns JSON',
      platform: ClaimPlatform.Web,
      lanes: ['ui'],
    });
    // LLM says ui — keyword regex would say api, but LLM wins
    expect(types).toEqual(['ui']);
  });

  test('falls back to keywords when lanes is empty array', () => {
    const types = classifyClaimTypes({
      claim: 'Token swap interface',
      passCondition: 'Pass if swap returns quote',
      platform: ClaimPlatform.Web,
      lanes: [],
    });
    // Empty lanes → keyword fallback → wallet-transact from "swap"
    expect(types.includes('wallet-transact')).toBe(true);
  });

  // ---- LLM-provided platform classification (keyword fallback via lanes: []) ----

  test('claim with platform: "game_server" gets external-platform lane', () => {
    const types = classifyClaimTypes({
      claim: '1v1 duel arena with SOL wager system',
      passCondition: 'Pass if duel arena loads and wager system works',
      platform: ClaimPlatform.GameServer,
      lanes: [],
    });
    expect(types.includes('external-platform')).toBe(true);
  });

  test('claim with platform: "discord_bot" gets external-platform lane', () => {
    const types = classifyClaimTypes({
      claim: 'Price alert notifications',
      passCondition: 'Pass if bot sends alerts',
      platform: ClaimPlatform.DiscordBot,
      lanes: [],
    });
    expect(types.includes('external-platform')).toBe(true);
  });

  test('claim with platform: "web" does NOT get external-platform lane', () => {
    const types = classifyClaimTypes({
      claim: 'Token swap interface',
      passCondition: 'Pass if swap form returns a price quote',
      platform: ClaimPlatform.Web,
      lanes: [],
    });
    expect(types.includes('external-platform')).toBe(false);
  });

  test('claim without platform field falls back to keyword heuristics', () => {
    // Keyword "minecraft" triggers external-platform
    const withKeyword = classifyClaimTypes({
      claim: 'Minecraft server deposit command',
      passCondition: 'Pass if /deposit works in-game',
      platform: ClaimPlatform.Web,
      lanes: [],
    });
    expect(withKeyword.includes('external-platform')).toBe(true);

    // No keywords — no external-platform
    const withoutKeyword = classifyClaimTypes({
      claim: '1v1 duel arena with SOL wager system',
      passCondition: 'Pass if duel arena loads',
      platform: ClaimPlatform.Web,
      lanes: [],
    });
    expect(withoutKeyword.includes('external-platform')).toBe(false);
  });

  test('keyword external-platform detection still works alongside LLM platform', () => {
    // Even with platform: "web", keyword "discord bot" should add external-platform
    const types = classifyClaimTypes({
      claim: 'Discord bot moderation commands',
      passCondition: 'Pass if bot responds to commands',
      platform: ClaimPlatform.Web, // LLM got it wrong, but keyword catches it
      lanes: [],
    });
    expect(types.includes('external-platform')).toBe(true);
  });

  // ---- Keyword tests (exercised via lanes: [] to hit fallback path) ----

  test('classifies API claims', () => {
    const types = classifyClaimTypes({
      claim: 'Public API exists',
      passCondition: 'GET /api/v1/repos returns JSON response',
      platform: ClaimPlatform.Web,
      lanes: [],
    });
    expect(types.includes('api')).toBe(true);
  });

  test('classifies realtime claims as realtime + ui', () => {
    const types = classifyClaimTypes({
      claim: 'Live feed updates in realtime',
      passCondition: 'WebSocket stream shows new events',
      platform: ClaimPlatform.Web,
      lanes: [],
    });
    expect([...types].sort()).toEqual(['realtime', 'ui'].sort());
  });

  test('defaults to ui when no strong hints', () => {
    const types = classifyClaimTypes({
      claim: 'Platform is usable',
      passCondition: 'User can navigate and complete workflow',
      platform: ClaimPlatform.Web,
      lanes: [],
    });
    expect(types).toEqual(['ui']);
  });

  test('does not classify generic ui wording as api', () => {
    const types = classifyClaimTypes({
      claim: 'Onboarding dashboard',
      passCondition: 'Pass if user can get started from dashboard and post a comment in UI',
      platform: ClaimPlatform.Web,
      lanes: [],
    });
    expect(types.includes('api')).toBe(false);
    expect(types.includes('ui')).toBe(true);
  });

  test('"token" in crypto context does not trigger API lane', () => {
    const types = classifyClaimTypes({
      claim: 'Users can view token prices',
      passCondition: 'Token price chart loads with data',
      platform: ClaimPlatform.Web,
      lanes: [],
    });
    expect(types.includes('api')).toBe(false);
    expect(types.includes('ui')).toBe(true);
  });

  test('"auth" in wallet context does not trigger API lane', () => {
    const types = classifyClaimTypes({
      claim: 'Auth required to access premium features',
      passCondition: 'Dashboard loads after wallet authentication',
      platform: ClaimPlatform.Web,
      lanes: [],
    });
    expect(types.includes('api')).toBe(false);
  });

  test('launchpad claim gets wallet-transact + wallet-connect', () => {
    const types = classifyClaimTypes({
      claim: 'Token launchpad with configurable creator fee split',
      passCondition: 'User can launch a token with custom fee settings',
      platform: ClaimPlatform.Web,
      lanes: [],
    });
    expect(types.includes('wallet-transact')).toBe(true);
    expect(types.includes('wallet-connect')).toBe(true);
  });

  test('deploy token claim gets wallet-transact', () => {
    const types = classifyClaimTypes({
      claim: 'Deploy token feature',
      passCondition: 'User can deploy token on-chain',
      platform: ClaimPlatform.Web,
      lanes: [],
    });
    expect(types.includes('wallet-transact')).toBe(true);
    expect(types.includes('wallet-connect')).toBe(true);
  });

  test('generic "create" does NOT trigger wallet-transact', () => {
    const types = classifyClaimTypes({
      claim: 'Create an account',
      passCondition: 'Registration form works',
      platform: ClaimPlatform.Web,
      lanes: [],
    });
    expect(types.includes('wallet-transact')).toBe(false);
    expect(types.includes('ui')).toBe(true);
  });

  test('token-gated claim gets wallet-transact (Fix #1)', () => {
    const types = classifyClaimTypes({
      claim: 'Token-gated AI briefing chat interface',
      passCondition: 'Wallet holding 50K+ VISION tokens unlocks AI chat',
      platform: ClaimPlatform.Web,
      lanes: [],
    });
    expect(types.includes('wallet-transact')).toBe(true);
    expect(types.includes('wallet-connect')).toBe(true);
  });

  test('"minting" gets wallet-transact (gerund form of mint)', () => {
    const types = classifyClaimTypes({
      claim: 'Molt domain minting with OpenClaw agent',
      passCondition: 'Pass if user can mint a domain',
      platform: ClaimPlatform.Web,
      lanes: [],
    });
    expect(types.includes('wallet-transact')).toBe(true);
    expect(types.includes('wallet-connect')).toBe(true);
  });

  test('"unlock" in wallet context triggers wallet-transact (Fix #1)', () => {
    const types = classifyClaimTypes({
      claim: 'Premium dashboard unlock',
      passCondition: 'Holding tokens unlocks premium features',
      platform: ClaimPlatform.Web,
      lanes: [],
    });
    expect(types.includes('wallet-transact')).toBe(true);
  });

  // ---- Code/doc override ----

  // NOTE: The code/doc override now tests claim.claim only (not passCondition),
  // consistent with the rest of lane classification — passCondition keywords like
  // "code review" or "GitHub repository" no longer influence lane assignment.

  test('open-source in claim text strips wallet + ui lanes', () => {
    const types = classifyClaimTypes({
      claim: 'Open-source trading agent',
      passCondition: 'Pass if the GitHub repository contains executable scripts or source code',
      platform: ClaimPlatform.Web,
      lanes: [],
    });
    // "open-source" in claim text triggers override, "trade" → wallet-transact stripped
    expect(types.includes('wallet-transact')).toBe(false);
    expect(types.includes('wallet-connect')).toBe(false);
    expect(types.includes('ui')).toBe(false);
    // Should have api lane (for HTTP/GitHub navigation)
    expect(types.includes('api')).toBe(true);
  });

  test('code/doc keywords ONLY in passCondition do NOT trigger override', () => {
    // "code review" and "source code" are in passCondition only — override
    // should NOT trigger since we now classify from claim text only.
    const types = classifyClaimTypes({
      claim: 'Audited smart contract with trade functionality',
      passCondition: 'Pass if code review shows verified source code on GitHub',
      platform: ClaimPlatform.Web,
      lanes: [],
    });
    // "trade" in claim text → wallet-transact, override doesn't fire
    expect(types.includes('wallet-transact')).toBe(true);
    expect(types.includes('wallet-connect')).toBe(true);
  });

  test('open-source in passCondition only does NOT trigger override', () => {
    const types = classifyClaimTypes({
      claim: 'DeFi protocol with swap',
      passCondition: 'Pass if open-source codebase is publicly accessible',
      platform: ClaimPlatform.Web,
      lanes: [],
    });
    // "swap" in claim text → wallet-transact, "open-source" only in passCondition
    expect(types.includes('wallet-transact')).toBe(true);
    expect(types.includes('wallet-connect')).toBe(true);
  });

  test('code/doc override triggers from claim text and strips wallet lanes', () => {
    // "open-source" and "repository" are in the claim text — override fires
    const types = classifyClaimTypes({
      claim: 'Links to open-source repository',
      passCondition: 'Pass if swap interface loads with token pairs',
      platform: ClaimPlatform.Web,
      lanes: [],
    });
    // "swap" only in passCondition → no wallet lanes from claim text
    // Override fires → strips any wallet lanes (none to strip) → falls back to api
    expect(types.includes('wallet-transact')).toBe(false);
    expect(types.includes('api')).toBe(true);
  });

  test('code/doc override falls back to api when all lanes stripped', () => {
    // "open-source" in claim text triggers override, no other lane keywords
    const types = classifyClaimTypes({
      claim: 'Open-source generic tool',
      passCondition: 'Pass if GitHub repository is public',
      platform: ClaimPlatform.Web,
      lanes: [],
    });
    // Override fires from "open-source" in claim → falls back to api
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
      lanes: ['ui'],
    });
    expect(name).toBe('Minecraft (game server)');
  });

  test('does not bleed platform name from sibling claims', () => {
    const name = detectPlatformName({
      claim: '1v1 duel arena with SOL wager system',
      passCondition: 'Pass if duel arena loads',
      platform: ClaimPlatform.Web,
      lanes: ['ui'],
    });
    expect(name).toBe('an external platform');
  });

  test('falls back to LLM platform value when no keywords match', () => {
    const name = detectPlatformName({
      claim: '1v1 duel arena with SOL wager system',
      passCondition: 'Pass if duel arena loads',
      platform: ClaimPlatform.GameServer,
      lanes: ['ui'],
    });
    expect(name).toBe('a game server');
  });

  test('returns "an external platform" when nothing matches', () => {
    const name = detectPlatformName({
      claim: 'Some generic feature',
      passCondition: 'Pass if it works',
      platform: ClaimPlatform.Web,
      lanes: ['ui'],
    });
    expect(name).toBe('an external platform');
  });

  test('detects Discord bot from claim text', () => {
    const name = detectPlatformName({
      claim: 'Discord bot moderation commands',
      passCondition: 'Pass if bot responds',
      platform: ClaimPlatform.Web,
      lanes: ['ui'],
    });
    expect(name).toBe('a Discord bot');
  });

  test('detects Telegram bot from claim text', () => {
    const name = detectPlatformName({
      claim: 'Telegram bot trading alerts',
      passCondition: 'Pass if bot sends alerts',
      platform: ClaimPlatform.Web,
      lanes: ['ui'],
    });
    expect(name).toBe('a Telegram bot');
  });
});
