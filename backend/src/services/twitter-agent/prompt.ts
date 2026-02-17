// ============================================
// prompt.ts — LLM claim extraction via Claude Sonnet
// ============================================
// Contains the system prompt for extracting structured utility claims,
// the message builder, and the function that calls Claude and parses
// the response into validated ExtractedClaim objects.

import { ExtractedClaim } from '../../types/twitter';
import { anthropic, CLAIM_EXTRACTION_TEMPERATURE, LLM_TIMEOUT } from './config';
import { ModelResult, RawClaim } from './types';
import { withRetry } from './utils';

// ============================================
// System prompt for Claude
// ============================================
// This prompt tells Claude to extract ONLY live, usable features from
// a crypto project's tweets. It returns structured JSON with claim text
// and a pass condition for browser verification.
//
// Key rules:
// - Only LIVE features (skip "coming soon", "roadmap", "planned")
// - Each distinct product/tool gets its own claim (no umbrella claims)
// - Max 3 claims — only core product features, ranked by importance
// - Pass conditions start with "Pass if ..." and describe an observable outcome
const SYSTEM_PROMPT = `\
You extract concrete, already-live utility features from a crypto project's X/Twitter bio and recent tweets.

Respond with JSON only. No markdown. No explanations.

Output format:

{
  "claims": [
    {
      "claim": "...",
      "pass_condition": "Pass if ..."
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

RULES FOR "pass_condition"
This must describe the observable system response that proves the feature actually works.

Start EVERY pass_condition with:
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

GOOD pass_condition examples:
- "Pass if swap form returns a price quote after entering token amounts"
- "Pass if sent chat message appears instantly in conversation"
- "Pass if generated browser-source URL loads and displays live token price"
- "Pass if dashboard table populates with wallet data"
- "Pass if API key appears after clicking generate"

BAD pass_condition examples:
- "Feature works"
- "Page loads"
- "Widget is visible"
- "Open page and check inputs"
- "Navigate to dashboard"

For ingress_write/API claims, pass_condition must include BOTH:
- an action (request/submit/push/create/write), and
- an observable outcome (success response and/or newly retrievable item in UI/feed/API)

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

// ============================================
// buildUserMessage — Format bio + tweets for the LLM
// ============================================
// Combines the account bio and all fetched tweets into a single string
// that becomes the user message in the Claude API call.
export function buildUserMessage(bio: string, tweets: string[]): string {
  const parts: string[] = [];
  parts.push(`Bio: ${bio}`);
  // Number each tweet so the LLM can reference them if needed
  const tweetBlock = tweets.map((t, i) => `Tweet ${i + 1}: ${t}`).join('\n\n');
  if (tweetBlock) parts.push(`Recent tweets:\n${tweetBlock}`);
  return parts.join('\n\n');
}

// ============================================
// extractClaimsWithModel — Call Claude and parse the response
// ============================================
// Sends the user message to Claude Sonnet with the claim extraction prompt.
// Parses the JSON response, validates each claim object, and returns
// the validated claims plus token usage for cost tracking.
//
// On failure (timeout, parse error, etc.), returns empty claims with
// zero usage — the pipeline continues gracefully without claims.
export async function extractClaimsWithModel(model: string, userMessage: string): Promise<ModelResult> {
  try {
    const response = await withRetry(async () => {
      // Set up a timeout — if Claude takes longer than LLM_TIMEOUT,
      // we reject the promise rather than waiting indefinitely.
      let timer: ReturnType<typeof setTimeout>;
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${model} timed out after ${LLM_TIMEOUT}ms`)), LLM_TIMEOUT);
      });

      try {
        return await Promise.race([
          anthropic.messages.create({
            model,
            max_tokens: 2048,
            temperature: CLAIM_EXTRACTION_TEMPERATURE,
            system: SYSTEM_PROMPT,
            messages: [{ role: 'user', content: userMessage }],
          }),
          timeoutPromise,
        ]);
      } finally {
        clearTimeout(timer!);
      }
    }, `${model} extraction`);

    // Extract the text content from the response
    let text = response.content[0].type === 'text' ? response.content[0].text : '';

    // Strip markdown code fences if the LLM wraps its JSON in ```json ... ```
    text = text
      .replace(/^```(?:json)?\s*\n?/i, '')
      .replace(/\n?```\s*$/i, '')
      .trim();

    // Parse the JSON response
    const parsed = JSON.parse(text) as { claims?: RawClaim[] };
    const rawClaims: RawClaim[] = Array.isArray(parsed.claims) ? parsed.claims : [];

    // Validate each claim object has the required fields.
    // If the LLM returns a malformed claim (missing fields), skip it
    // rather than crashing downstream code that expects the full shape.
    const claims: ExtractedClaim[] = rawClaims
      .filter(
        (c): c is RawClaim & { claim: string; pass_condition: string } =>
          !!c && typeof c.claim === 'string' && typeof c.pass_condition === 'string',
      )
      .map((c) => ({
        claim: c.claim,
        pass_condition: c.pass_condition,
      }));

    // Return claims plus actual token counts from the API response
    return {
      claims,
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    };
  } catch (err: any) {
    console.error(`[X] ${model} analysis failed:`, err.message);
    // On failure, return zero usage — we still got billed for the input tokens
    // but we can't know the exact count without a successful response
    return { claims: [], inputTokens: 0, outputTokens: 0 };
  }
}
