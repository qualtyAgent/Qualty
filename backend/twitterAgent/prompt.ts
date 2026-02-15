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
const SYSTEM_PROMPT = `You extract concrete utility claims from a crypto project's X/Twitter account. Given a bio and recent tweets, list ONLY features that are already live and usable — skip anything announced, teased, or roadmapped but not yet launched.

Respond with JSON only, no markdown fences:
{
  "claims": [
    {
      "claim": "Buy bot widget",
      "mentions": 8,
      "verify": "Click 'Buy Bot' or 'Widgets' in nav, look for widget builder UI",
      "details": ["Custom fonts and colors", "Blacklist filter for spam"]
    }
  ]
}

Rules:
- "claim": short phrase (under 12 words) naming one distinct product, widget, tool, or feature that a user can independently access and use
- "mentions": total count of tweets referencing this claim OR any of its details
- "verify": a short navigation hint for a browser bot — which nav link, button, or page section to check. Keep under 20 words. Example: "Click 'Swap' in nav, look for token input form"
- "details": array of updates, configuration options, or improvements specific to THIS feature (e.g. "Custom color themes", "Added TTS support"). Each detail under 10 words. Use empty array [] if none
- IMPORTANT: each independently usable feature gets its own claim. Do NOT lump multiple distinct products/widgets/tools into one umbrella claim. If a project has a chat widget AND a buy bot AND a donation system, those are 3 separate claims, not sub-features of one "widgets" claim
- Only group things in "details" that are configuration options, updates, or improvements to that specific feature
- ONLY include features that tweets describe as already live, shipped, or usable right now
- SKIP anything described as "coming soon", "in development", "roadmap", "planned", "announcing soon", or "stay tuned"
- Max 10 top-level claims, ranked by mention count (most mentioned first)
- Skip: price talk, memes, engagement farming, partnerships, roadmap promises
- If there are no concrete live claims, return an empty claims array`;

// ============================================
// buildUserMessage — Format bio + tweets for the LLM
// ============================================
// Combines the account bio and top-scored tweets into a single string
// that becomes the user message in the Claude API call.
export function buildUserMessage(bio: string, tweets: string[]): string {
  const parts: string[] = [];
  parts.push(`Bio: ${bio}`);
  // Number each tweet so the LLM can reference them if needed
  const tweetBlock = tweets.map((t, i) => `Tweet ${i + 1}: ${t}`).join("\n\n");
  if (tweetBlock) parts.push(`Tweets (ranked by relevance):\n${tweetBlock}`);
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
