// ============================================
// claimClassifier.ts — Deterministic claim lane classification
// ============================================
// Classifies each claim into one or more execution lanes before investigation:
//   - api: endpoint/HTTP/bearer/header/JSON behaviors
//   - realtime: live/feed/stream/ws/sse behaviors
//   - ui: interactive workflow claims
//   - wallet-connect: wallet connection, message signing, portfolio views (read-only)
//   - wallet-transact: swaps, staking, SOL transfers, holder-gated content (on-chain writes)
//
// Multi-lane is allowed — a claim can have multiple lanes (e.g., both 'wallet-transact' + 'ui').
// wallet-transact implies wallet-connect (transact always adds both sub-lanes).
// Unknown claims default to ui.
//
// WHY HEURISTIC KEYWORD DETECTION:
//   Claims are classified BEFORE investigation begins, not during. This enables
//   pre-investigation decisions like "skip wallet-lane claims when funding fails"
//   (Plan 02's degraded mode). Keyword detection is imperfect but good enough for
//   pre-classification — the investigation itself determines the actual behavior.

import { ClaimLane, ClaimPlatform } from '../../types/claim';
import { ExtractedClaim } from './types';

// ============================================
// Lane keyword arrays — words that suggest a specific execution lane
// ============================================
// Each array contains regex-safe strings. Multi-word patterns use \\s* for
// flexible whitespace matching (e.g., "status\\s*code" matches "status code"
// and "statuscode").

const API_HINT_WORDS = [
  'api',
  'endpoint',
  'http',
  'https',
  'request',
  'rest',
  'graphql',
  'rpc',
  'webhook',
  'header',
  'headers',
  'bearer',
  // "token" omitted — in crypto context it almost always means "crypto token," not "API auth token."
  // "auth" omitted — in crypto context it usually means "wallet authentication," not "API auth headers."
  // Unambiguous API-auth terms (bearer, oauth) are kept.
  'oauth',
  'json',
  'response',
  'status\\s*code',
];

const REALTIME_HINT_WORDS = [
  'realtime',
  'real-time',
  'live',
  'stream',
  'streaming',
  'feed',
  'activity\\s*feed',
  'timeline',
  'socket',
  'websocket',
  'ws',
  'sse',
  'eventsource',
  'subscribe',
];

const UI_HINT_WORDS = [
  'ui',
  'ux',
  'page',
  'screen',
  'button',
  'form',
  'input',
  'workflow',
  'wizard',
  'modal',
  'drawer',
  'tab',
  'toggle',
  'search',
  'click',
  'type',
  'submit',
  'generate',
  'copy',
];

// Keywords that indicate a claim requires on-chain TRANSACTIONS (writes).
// The "wallet-transact" lane means the claim involves swapping tokens, staking,
// transferring SOL, or other DeFi operations that write to the blockchain.
// wallet-transact implies wallet-connect — you need a connected wallet to transact.
//
// HOW IT'S USED: Degraded mode checks for 'wallet-transact' to determine which
// claims to skip when wallet funding fails. wallet-connect claims can still run
// without funding (read-only wallet interaction).
//
// WHY THESE KEYWORDS: They cover the common DeFi transaction vocabulary — swap,
// stake, bridge, airdrop, deposit, withdraw, etc. "holder" keywords are included
// because holder-gated content typically requires token ownership (a transact operation).
// Launchpad keywords (launch, launchpad, deploy token, create token) are included
// because token creation flows always involve on-chain transactions. "launch" alone
// is safe — in crypto context it almost always means token launch, not "launch an app."
// "deploy" and "create" are kept compound (deploy\s*token, create\s*token) to avoid
// false positives on generic uses like "deploy a server" or "create an account."
const WALLET_TRANSACT_HINT_WORDS = [
  'swap',
  'buy',
  'buying',
  'purchase',
  'purchasing',
  'sell',
  'trade',
  'stake',
  'staking',
  'unstake',
  'transaction',
  'transfer',
  'send\\s*sol',
  'dex',
  'liquidity',
  'pool',
  'yield',
  'farm',
  'mint',
  'minting',
  'bridge',
  'airdrop',
  'claim\\s*tokens',
  'ticket\\s*purchase',
  'buy\\s*(a\\s*)?ticket',
  'buying\\s*(a\\s*)?ticket',
  'buy\\s*tickets',
  'buying\\s*tickets',
  'deposit',
  'withdraw',
  'lending',
  'borrow',
  'holder',
  'holders\\s*only',
  'hold\\s*token',
  'for\\s*holders',
  'launch',
  'launchpad',
  'deploy\\s*token',
  'create\\s*token',
  // "buyer" — covers "last-buyer-wins" style claims where \bbuy\b doesn't match
  // because "buyer" has no word boundary after "buy". Unambiguously transactional.
  'buyer',
  // Fix #1: Token-gating patterns — claims like "token-gated chat" or "holding 50K
  // tokens unlocks..." require the agent to acquire tokens via swap, which needs
  // a funded wallet. Without these, token-gated claims get classified as wallet-connect
  // only (read-only), and the wallet isn't funded upfront.
  'token[\\s-]*gated',
  'holding.*tokens',
  'need.*tokens',
  'require.*tokens',
  'unlock',
];

// Keywords that indicate a claim requires wallet CONNECTION (read-only).
// The "wallet-connect" lane means the claim involves connecting a wallet,
// signing messages, viewing portfolio data, or checking token balances.
// These are read-only operations that do NOT require a funded wallet.
//
// WHY SEPARATE: Splitting connect vs transact lets the orchestrator make
// smarter degraded-mode decisions — connect-only claims can proceed without
// funding, while transact claims must be skipped.
const WALLET_CONNECT_HINT_WORDS = ['connect\\s*wallet', 'wallet', 'sign\\s*message', 'portfolio', 'token\\s*balance'];

// Build regex from each keyword array — \\b word boundaries prevent partial matches
// (e.g., "api" won't match "capital"). Case-insensitive for flexible claim text matching.
const API_HINTS = new RegExp(`\\b(${API_HINT_WORDS.join('|')})\\b`, 'i');
const REALTIME_HINTS = new RegExp(`\\b(${REALTIME_HINT_WORDS.join('|')})\\b`, 'i');
const UI_HINTS = new RegExp(`\\b(${UI_HINT_WORDS.join('|')})\\b`, 'i');

// Two separate wallet regexes for the sub-lane split.
// WALLET_TRANSACT_HINTS is checked first — if it matches, both wallet-transact
// AND wallet-connect are added (transact implies connect).
// WALLET_CONNECT_HINTS is checked second — if it matches (but transact didn't),
// only wallet-connect is added.
const WALLET_TRANSACT_HINTS = new RegExp(`\\b(${WALLET_TRANSACT_HINT_WORDS.join('|')})\\b`, 'i');
const WALLET_CONNECT_HINTS = new RegExp(`\\b(${WALLET_CONNECT_HINT_WORDS.join('|')})\\b`, 'i');

// Matches URL-like paths in claim text (e.g., "/api/v1/tokens" or "/swap").
// Used as a secondary signal for the API lane — if the claim mentions a path,
// it likely involves an HTTP endpoint.
const TEXTUAL_ENDPOINT = /\/[a-z0-9][a-z0-9/_-]*/i;

// Pass condition keywords that signal code/documentation verification.
// When a claim's pass condition mentions these, the investigator should browse
// a repository (HTTP navigation) rather than interact with a trading UI or wallet.
// Only tested against passCondition (not claim text) to avoid false triggers on
// generic uses like "open-source community" in a marketing claim.
const CODE_DOC_OVERRIDE_PATTERN =
  /\b(repository|source\s*code|codebase|github|open[- ]?source|executable\s+scripts?|code\s+review)\b/i;

/**
 * classifyClaimTypes — Assigns one or more execution lanes to a claim.
 *
 * Examines the claim text and pass condition for lane-specific keywords.
 * Returns an array of ClaimType values (multi-lane is normal).
 *
 * Lane priority:
 *   1. API — claim mentions endpoints, HTTP, tokens, headers
 *   2. Realtime — claim mentions live feeds, WebSocket, streaming
 *   3. UI — claim mentions pages, buttons, forms, workflows
 *   4. Wallet — claim mentions swap, stake, wallet, DeFi operations
 *   5. Default: 'ui' if no other lanes matched
 *
 * @param claim - The claim to classify (uses claim text + pass condition)
 * @returns Array of ClaimType lanes assigned to this claim
 */
// ============================================
// Keyword fallback for external-platform detection
// ============================================
// Used when claim.platform is absent (old claims without the LLM field).
// These keywords catch obvious external platform references in claim text.
const EXTERNAL_PLATFORM_HINT_WORDS = [
  'minecraft',
  'game\\s*server',
  'in[\\s-]*game',
  'roblox',
  'fortnite',
  'discord\\s*bot',
  'telegram\\s*bot',
  'telegram\\s*mini\\s*app',
  'mobile\\s*app',
  'ios\\s*app',
  'android\\s*app',
  'desktop\\s*app',
  'chrome\\s*extension',
  'browser\\s*extension',
  'firefox\\s*(?:add[\\s-]*on|extension)',
  'extension\\s*sidebar',
];

const EXTERNAL_PLATFORM_HINTS = new RegExp(`\\b(${EXTERNAL_PLATFORM_HINT_WORDS.join('|')})\\b`, 'i');

// ============================================
// Platform name detection — maps claim text to human-readable platform names
// ============================================
// Used by the safety net to produce a descriptive evidence message like
// "a feature on Minecraft (game server)" instead of generic "an external platform".
const PLATFORM_NAMES: { pattern: RegExp; name: string }[] = [
  { pattern: /\bminecraft\b/i, name: 'Minecraft (game server)' },
  { pattern: /\broblox\b/i, name: 'Roblox (game server)' },
  { pattern: /\bfortnite\b/i, name: 'Fortnite (game server)' },
  { pattern: /\bdiscord\s*bot\b/i, name: 'a Discord bot' },
  { pattern: /\btelegram\s*bot\b/i, name: 'a Telegram bot' },
  { pattern: /\btelegram\s*mini\s*app\b/i, name: 'a Telegram Mini App' },
  { pattern: /\bmobile\s*app\b|\bios\s*app\b|\bandroid\s*app\b/i, name: 'a mobile app' },
  { pattern: /\bdesktop\s*app\b/i, name: 'a desktop app' },
  {
    pattern:
      /\bchrome\s*extension\b|\bbrowser\s*extension\b|\bfirefox\s*(?:add[\s-]*on|extension)\b|\bextension\s*sidebar\b/i,
    name: 'a browser extension',
  },
  { pattern: /\bgame\s*server\b|\bin[\\s-]*game\b/i, name: 'a game server' },
];

// Maps ClaimPlatform values to human-readable names for safety net messages.
// Used when the claim has a platform field but its text doesn't match any
// keyword patterns (e.g., "1v1 duel arena" with platform: "game_server").
const PLATFORM_VALUE_NAMES: Partial<Record<ClaimPlatform, string>> = {
  [ClaimPlatform.GameServer]: 'a game server',
  [ClaimPlatform.DiscordBot]: 'a Discord bot',
  [ClaimPlatform.TelegramBot]: 'a Telegram bot',
  [ClaimPlatform.TelegramMiniApp]: 'a Telegram Mini App',
  [ClaimPlatform.MobileApp]: 'a mobile app',
  [ClaimPlatform.DesktopApp]: 'a desktop app',
  [ClaimPlatform.BrowserExtension]: 'a browser extension',
  [ClaimPlatform.ThirdPartyIntegration]: 'a third-party product',
};

export function classifyClaimTypes(claim: ExtractedClaim): ClaimLane[] {
  // LLM-provided lanes — the extraction LLM classifies lanes alongside
  // claim + passCondition + platform in the same API call, giving it full project
  // context (bio + tweets). When the LLM provided specific lanes (not just the
  // default `['ui']`), use them directly instead of keyword heuristics.
  // Falls back to keyword regex below when lanes is the default `['ui']`.
  if (claim.lanes.length > 0) {
    return [...claim.lanes] as ClaimLane[];
  }

  // Use claim text ONLY for lane classification — pass conditions contain
  // incidental keywords ("API access", "response", "wallet", "live") that
  // describe HOW verification works, not WHAT the feature is. Including them
  // causes false lane assignments (e.g., "Telegram/Discord/API access" in a
  // pass condition injects a false 'api' lane on a UI marketplace claim).
  // Lowercase for case-insensitive comparison (regex is already case-insensitive,
  // but this ensures the input is normalized too).
  const text = claim.claim.toLowerCase();
  const lanes = new Set<ClaimLane>();

  // LLM-provided platform classification (preferred over keyword heuristics).
  // When present, this is more accurate because the LLM had full project context
  // (bio + tweets) during extraction — it can tell that "1v1 duel arena" is a
  // Minecraft feature even though the claim text doesn't mention Minecraft.
  // Treat missing/null/undefined platform as 'web' — old claims saved before the
  // platform column was added have NULL in the DB, and should default to web.
  if (claim.platform && claim.platform !== ClaimPlatform.Web) {
    lanes.add('external-platform');
  }

  // Keyword-based external-platform detection — fallback for old claims without
  // the platform field, and additive for all claims (catches edge cases where
  // the LLM set platform: "web" incorrectly).
  if (EXTERNAL_PLATFORM_HINTS.test(text)) lanes.add('external-platform');

  // Check each lane's keyword regex against the combined claim text
  if (API_HINTS.test(text) || TEXTUAL_ENDPOINT.test(text)) lanes.add('api');
  if (REALTIME_HINTS.test(text)) lanes.add('realtime');
  if (UI_HINTS.test(text)) lanes.add('ui');

  // Wallet sub-lane classification — additive, not exclusive. A claim can be
  // both 'wallet-transact' + 'ui' (e.g., "click the swap button to exchange tokens").
  //
  // Check transact first — if a claim involves on-chain writes, it also needs
  // wallet connection (transact implies connect). If only connect keywords match,
  // the claim is read-only wallet interaction (no funding needed).
  if (WALLET_TRANSACT_HINTS.test(text)) {
    // On-chain transaction detected — add both sub-lanes (transact implies connect)
    lanes.add('wallet-transact');
    lanes.add('wallet-connect');
  } else if (WALLET_CONNECT_HINTS.test(text)) {
    // Read-only wallet interaction — connection only, no on-chain writes
    lanes.add('wallet-connect');
  }

  // Realtime claims usually involve UI observations too.
  if (lanes.has('realtime')) lanes.add('ui');

  // Code/doc override: when the claim text explicitly mentions source code
  // verification (repository, GitHub, open-source, etc.), strip misleading
  // transactional and UI lanes. The investigator should navigate to a repo
  // via HTTP, not try to swap tokens or interact with a trading UI.
  // Uses claim text only (consistent with the rest of this function).
  if (CODE_DOC_OVERRIDE_PATTERN.test(claim.claim)) {
    lanes.delete('wallet-transact');
    lanes.delete('wallet-connect');
    // Only remove 'ui' if another lane remains — keep at least one lane
    if (lanes.size > 1) lanes.delete('ui');
    // If all lanes were stripped, fall back to 'api' (appropriate for GitHub/HTTP navigation)
    if (lanes.size === 0) lanes.add('api');
  }

  // Safe default for generic claims — if no keywords matched, assume UI.
  if (lanes.size === 0) lanes.add('ui');

  return [...lanes];
}

/**
 * Detects a human-readable platform name for safety net evidence messages.
 *
 * Checks two sources in order:
 * 1. Keyword patterns in the claim's own text (e.g., "Minecraft" → "Minecraft (game server)")
 * 2. The claim's LLM-provided `platform` field (e.g., `game_server` → "a game server")
 *
 * Falls back to "an external platform" if nothing matches.
 *
 * @param claim - The claim to detect the platform name for
 */
export function detectPlatformName(claim: ExtractedClaim): string {
  // 1. Check the claim's own text for specific platform keywords
  const text = `${claim.claim} ${claim.passCondition}`;
  for (const { pattern, name } of PLATFORM_NAMES) {
    if (pattern.test(text)) return name;
  }

  // 2. Fall back to the LLM-provided platform value
  const platformName = PLATFORM_VALUE_NAMES[claim.platform];
  return platformName ?? 'an external platform';
}
