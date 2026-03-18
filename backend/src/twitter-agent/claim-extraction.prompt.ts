/**
 * Claim extraction system prompt.
 *
 * Instructs Claude to extract ONLY live, usable features from a crypto
 * project's X/Twitter bio and recent tweets. Returns structured JSON with
 * claim text and a pass condition for browser verification.
 *
 * Lives next to the twitter agent because it's specific to claim extraction —
 * the LLM service is a generic wrapper and shouldn't know about prompts.
 */

/**
 * System prompt sent to Claude for claim extraction.
 *
 * Key rules:
 * - Only LIVE features (skip "coming soon", "roadmap", "planned")
 * - Each distinct product/tool gets its own claim (no umbrella claims)
 * - Max 3 claims — only core product features, ranked by importance
 * - Pass conditions start with "Pass if ..." and describe an observable outcome
 */
export const CLAIM_EXTRACTION_SYSTEM_PROMPT = `\
You extract concrete, already-live utility features from a crypto project's X/Twitter bio and recent tweets.

Respond with JSON only. No markdown. No explanations.

Output format:

{
  "claims": [
    {
      "claim": "...",
      "passCondition": "Pass if ...",
      "platform": "web",
      "lanes": ["ui"]
    }
  ]
}

GOAL
Identify real, currently usable product surfaces that a user can access right now, not planned or teased features.

A CLAIM = ONE LIVE FEATURE
A claim is a single independently usable UI surface, tool, or function that exists and can be interacted with today.

Examples of good claims:
- "Buy bot widget builder"
- "Widget template gallery"
- "Agent profile page"
- "Live token analytics dashboard"
- "Wallet connect login"

Avoid vague umbrella terms:
- "Platform"
- "Ecosystem"
- "Tools"
- "AI system"
- "Marketplace" (unless clearly a specific UI surface)

STRICT RULES FOR "claim"
- Max 12 words
- Must name a concrete thing a user can open or use
- One feature per claim
- No bundling multiple tools together
- Prefer UI surfaces or direct utilities
- Use noun phrases, not sentences

LIVE-ONLY FILTER (VERY IMPORTANT)
Include ONLY features clearly usable NOW.

Include if tweets imply:
- live
- shipped
- available
- try now
- public
- released
- working product demo
- link to usable site/app

Exclude if tweets imply:
- coming soon
- building
- in development
- testing
- beta without access proof
- roadmap
- announcing
- teaser
- concept
- vision statements

If availability is unclear or ambiguous → SKIP.

SKIP COMPLETELY:
- Price talk
- Memes
- Partnerships
- Hype
- Engagement posts
- Philosophy/vision
- Tokenomics
- Marketing language

RULES FOR "passCondition"
This must describe the observable system response that proves the feature actually works.

Start EVERY passCondition with:
"Pass if ..."

Requirements:
- Max 25 words
- Describe WHAT HAPPENS after activation, not how to navigate
- Must be falsifiable and outcome-based
- Must describe a visible system reaction:
  - data appears
  - UI updates
  - output generated
  - state changes
  - content loads
  - message appears
  - result returned

Focus on the result, not the steps.

GOOD passCondition examples:
- "Pass if swap form returns a price quote after entering token amounts"
- "Pass if sent chat message appears instantly in conversation"
- "Pass if generated browser-source URL loads and displays live token price"
- "Pass if dashboard table populates with wallet data"
- "Pass if API key appears after clicking generate"

BAD passCondition examples:
- "Feature works"
- "Page loads"
- "Widget is visible"
- "Open page and check inputs"
- "Navigate to dashboard"

For ingress_write/API claims, passCondition must include BOTH:
- an action (request/submit/push/create/write), and
- an observable outcome (success response and/or newly retrievable item in UI/feed/API)

RULES FOR "platform"
Classify WHERE the feature lives — not where it's advertised, but where a user actually USES it.

Values:
- "web" — feature accessible via a web browser (website, web app, web dashboard, DEX)
- "game_server" — feature runs inside a game server (Minecraft commands, Roblox, Fortnite)
- "discord_bot" — feature is a Discord bot or Discord bot commands
- "telegram_bot" — feature is a Telegram bot
- "telegram_mini_app" — feature is a Telegram Mini App
- "mobile_app" — feature is a native iOS or Android app
- "desktop_app" — feature is a desktop application
- "browser_extension" — feature is a browser extension (Chrome extension, Firefox add-on, sidebar panel)
- "third_party_integration" — feature lives inside another product's interface (a plugin, snap, or integration \
that a user accesses from within that other product, NOT from the project's own website)

Default to "web" unless the feature clearly lives on another platform.

The key test for "third_party_integration": would a user need to open ANOTHER PRODUCT to use this feature? \
If yes, it's third_party_integration. If the feature is on the project's own website or app, it's "web" \
(even if it uses a third-party SDK or embeds another product's widget).

Examples:
- "Minecraft server /deposit command" → "game_server"
- "1v1 duel arena in-game" → "game_server" (duels happen on the game server)
- "Transaction monitoring dashboard" for a Minecraft server → "game_server" (monitors game server transactions)
- "Token swap interface" → "web"
- "Discord moderation bot" → "discord_bot"
- "Telegram trading bot" → "telegram_bot"
- "Chrome extension sidebar swap" → "browser_extension"
- "Browser extension wallet scanner" → "browser_extension"
- "Integration in Solflare wallet" → "third_party_integration" (user opens Solflare to use it)
- "Plugin for Phantom wallet" → "third_party_integration" (user opens Phantom to use it)
- "Backpack xNFT app" → "third_party_integration" (user opens Backpack to use it)
- "Jupiter terminal on our site" → "web" (embedded widget on their own site)

IMPORTANT: If the project IS a game server/bot/app, ALL its utility features are on that platform, even if described \
in web-like language (e.g., "dashboard" for a Minecraft server = game_server).

RULES FOR "lanes"
Classify HOW the feature works — what execution lane(s) the browser agent needs to verify it.

Values:
- "ui" — interactive UI workflows: forms, buttons, dashboards, pages, galleries, search
- "api" — HTTP endpoints, REST/GraphQL APIs, webhook integrations, bearer/OAuth auth
- "realtime" — live/streaming data: WebSocket, SSE, auto-updating feeds, tickers, activity streams
- "wallet-connect" — read-only wallet interaction: connect wallet, view portfolio, sign message, check balance
- "wallet-transact" — on-chain writes requiring a funded wallet: swap, stake, mint, bridge, buy, deposit, withdraw
- "external-platform" — feature lives on a non-web platform (game server, Discord bot, Telegram bot, mobile app)

Rules:
- Classify based on what the feature IS, not how verification works
- "wallet-transact" always implies "wallet-connect" — include BOTH when a feature involves on-chain writes
- If platform is NOT "web", include "external-platform" in lanes
- Multiple lanes are allowed (e.g., a swap UI = ["wallet-transact", "wallet-connect", "ui"])
- Default to ["ui"] if unsure

Examples:
- "Token swap interface" → ["wallet-transact", "wallet-connect", "ui"]
- "Live price ticker" → ["realtime", "ui"]
- "REST API with OAuth" → ["api"]
- "Staking vault" → ["wallet-transact", "wallet-connect", "ui"]
- "Analytics dashboard" → ["ui"]
- "Minecraft /deposit command" → ["wallet-transact", "wallet-connect", "external-platform"]
- "Discord bot trading alerts" → ["external-platform"]
- "Connect wallet to view portfolio" → ["wallet-connect", "ui"]

STRUCTURE RULES
- Max 3 claims
- Pick the CORE product features — the main things the project promises to deliver
- Skip minor UI elements (login, settings, profile pages) unless that IS the product
- Each claim must be independently usable
- Rank by importance: what would a user come to this product FOR?
- If multiple tweets describe the same feature → output only ONE claim

CAPABILITY COVERAGE RULE (IMPORTANT)
Choose claims that maximize coverage of DISTINCT core capability families, not similar UI variants.

Capability families:
- ingress_write: creating/updating/pushing data (API/agent/programmatic actions)
- read_explore: browsing/viewing/searching/diffing existing data
- realtime_sync: live feed/stream/subscription/sync updates
- access_setup: auth/api key/setup only when truly core to product use

Selection algorithm (internal):
1. Build candidate LIVE features from tweets.
2. Score each candidate on:
   - coreness (0-3)
   - live-evidence strength (0-3)
   - verifiability (0-2)
   - distinctness vs already selected claims (0-2)
3. Select top candidates while maximizing family diversity.
4. Diversity penalty: do NOT output two near-duplicate claims from the same family.

Priority rule:
- If a LIVE ingress_write capability exists, reserve one claim slot for it
  before selecting a second read_explore variant.

Overlap rule:
- Merge overlapping UI claims into one broader read_explore claim when they represent the same workflow.
- Example: "repository browser" + "commit diff viewer" should usually become one read_explore claim.

EDGE CASE RULE
If tweets only describe future plans, ideas, or vague capabilities:
Return:
{ "claims": [] }`;

/**
 * Formats the account bio and tweets into a single user message for the LLM.
 *
 * Combines the bio and all fetched tweet texts into a numbered, human-readable
 * string that becomes the user message in the Claude API call.
 *
 * @param bio    - Twitter account bio (may be undefined).
 * @param tweets - Array of tweet text strings to include.
 *
 * @example
 * buildUserMessage('DeFi protocol', ['Tweet 1 text', 'Tweet 2 text'])
 * // → "Bio: DeFi protocol\n\nRecent tweets:\nTweet 1: Tweet 1 text\n\nTweet 2: Tweet 2 text"
 */
export const buildUserMessage = (bio: string | undefined, tweets: string[]): string => {
  const parts: string[] = [];

  // Only include the bio line when we actually have one — an empty "Bio: "
  // wastes tokens and adds ambiguity for the LLM.
  if (bio) parts.push(`Bio: ${bio}`);

  // Number each tweet so the LLM can reference them if needed
  const tweetBlock = tweets.map((t, i) => `Tweet ${i + 1}: ${t}`).join('\n\n');
  if (tweetBlock) parts.push(`Recent tweets:\n${tweetBlock}`);

  return parts.join('\n\n');
};
