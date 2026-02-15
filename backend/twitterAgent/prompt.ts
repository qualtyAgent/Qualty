// ============================================
// prompt.ts — LLM claim extraction via Claude Sonnet
// ============================================
// Contains the system prompt for extracting structured utility claims,
// the message builder, and the function that calls Claude and parses
// the response into validated ExtractedClaim objects.

// Config constants
import { anthropic, LLM_TIMEOUT } from "./config";

// Local types
import { RawClaim, ModelResult } from "./types";

// Retry wrapper for transient LLM failures
import { withRetry } from "./utils";

// Shared types from the backend root
import { ExtractedClaim } from "../types";

// ============================================
// System prompt for Claude Sonnet
// ============================================
// This prompt tells Sonnet to extract ONLY live, usable features from
// a crypto project's tweets. It returns structured JSON with claim text,
// mention count, browser verification hint, and optional details.
//
// Key rules:
// - Only LIVE features (skip "coming soon", "roadmap", "planned")
// - Each distinct product/tool gets its own claim (no umbrella claims)
// - Max 10 claims, ranked by mention count
// - Verification hints are written for the browser agent
const SYSTEM_PROMPT = `You extract concrete, already-live utility claims from a crypto project's X/Twitter account. Given a bio and recent tweets, list ONLY features that are already usable right now — skip anything announced, teased, or planned.

Respond with JSON only, no markdown fences:

{
  "claims": [
    {
      "claim": "Buy bot widget",
      "mentions": 8,
      "verify": "Open 'Widgets' page, click 'Buy Bot', confirm widget builder UI appears",
      "details": ["Custom fonts", "Blacklist filter"],
      "inputs": []
    }
  ]
}

DEFINITION OF A CLAIM
A claim = one independently usable product surface a user can access right now.

Prefer naming UI surfaces, not abstract abilities.
Good:
- "Agent listing cards"
- "Agent profile page"
- "Agent chat box"
- "Widget template gallery"
- "Buy bot widget builder"

Avoid vague/umbrella phrasing:
- "Marketplace"
- "Chat with agents"
- "Utility platform"
- "Tools"
- "Ecosystem"

RULES FOR "claim"
- Under 12 words
- Must refer to a concrete thing a user can open/use
- One feature per claim
- Do NOT lump multiple tools together
- If a project has 5 widgets → that is still ONE claim: "Widget template gallery"
- If it has chat + buy bot + donation system → those are 3 claims

RULES FOR "mentions"
- Count tweets referencing this feature OR its details
- Rough count is fine

RULES FOR "verify"
This is a navigation micro-plan for a browser agent.
It must be SHORT, ACTIONABLE, and EXECUTABLE.

Format style:
- "Open X, click Y, confirm Z"
- "Open homepage, confirm list of agent cards with prices"
- "Open agent page, type in chat box, click Send"

Requirements:
- Under 20 words
- Mention a concrete UI action:
  - Open
  - Click
  - Type
  - Submit
  - Confirm
- Include ONE observable outcome:
  - A page loads
  - Cards appear
  - A textbox is present
  - A button enables
  - A URL changes
  - A modal opens
  - A toast appears

DO NOT use vague language:
- "look for"
- "check for"
- "see if"
- "browse"
- "navigate around"

Replace vague phrasing with explicit steps.

Bad:
"Go to site and look for widget UI"

Good:
"Open 'Widgets', confirm template cards and token input field visible"

RULES FOR "details"
- Array of configuration options, improvements, or sub-features
- Each under 10 words
- Only things specific to THAT feature
- Use [] if none

Examples:
- "Custom themes"
- "TTS support"
- "Multi-token support"
- "Auto refresh"

RULES FOR "inputs"
List requirements needed to activate or test the feature.

Examples:
- []
- ["wallet connect"]
- ["sign in"]
- ["token address"]
- ["email"]
- ["credits"]

If tweets imply a gate (login, wallet, credits, API key), include it.

SPECIAL CASE: AUTH / PAYWALL
If a feature requires login/credits/wallet, you may include a separate claim like:

claim: "Sign-in gate for agent chat"
verify: "Open agent page, click Send, confirm sign-in prompt"
inputs: ["sign in"]

INCLUSION RULES
ONLY include features described as:
- live
- shipped
- available
- usable
- public
- working

SKIP anything described as:
- coming soon
- in development
- roadmap
- testing
- beta (unless clearly usable now)
- announcing soon
- stay tuned

SKIP:
- Price talk
- Memes
- Partnerships
- Hype posts
- Engagement farming
- Vision statements

STRUCTURE RULES
- Max 10 claims
- Rank by mention count (highest first)
- Each independently usable feature gets its own claim
- Do NOT merge separate tools into one

If there are no concrete live features:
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
  const tweetBlock = tweets.map((t, i) => `Tweet ${i + 1}: ${t}`).join("\n\n");
  if (tweetBlock) parts.push(`Recent tweets:\n${tweetBlock}`);
  return parts.join("\n\n");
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
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${model} timed out after ${LLM_TIMEOUT}ms`)), LLM_TIMEOUT);
      });

      try {
        return await Promise.race([
          anthropic.messages.create({
            model,
            max_tokens: 2048,
            system: SYSTEM_PROMPT,
            messages: [{ role: "user", content: userMessage }],
          }),
          timeoutPromise,
        ]);
      } finally {
        clearTimeout(timer!);
      }
    }, `${model} extraction`);

    // Extract the text content from the response
    let text = response.content[0].type === "text" ? response.content[0].text : "";

    // Strip markdown code fences if the LLM wraps its JSON in ```json ... ```
    text = text
      .replace(/^```(?:json)?\s*\n?/i, "")
      .replace(/\n?```\s*$/i, "")
      .trim();

    // Parse the JSON response
    const parsed = JSON.parse(text) as { claims?: RawClaim[] };
    const rawClaims: RawClaim[] = Array.isArray(parsed.claims) ? parsed.claims : [];

    // Validate each claim object has the required fields.
    // If the LLM returns a malformed claim (missing fields), skip it
    // rather than crashing downstream code that expects the full shape.
    const claims: ExtractedClaim[] = rawClaims
      .filter(
        (c): c is RawClaim & { claim: string; verify: string } =>
          !!c && typeof c.claim === "string" && typeof c.verify === "string",
      )
      .map((c) => ({
        claim: c.claim,
        mentions: typeof c.mentions === "number" ? c.mentions : 0,
        verify: c.verify,
        // Parse details array — filter to only valid strings, omit if empty
        ...(Array.isArray(c.details) && c.details.length > 0
          ? { details: c.details.filter((d): d is string => typeof d === "string" && d.trim().length > 0) }
          : {}),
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
