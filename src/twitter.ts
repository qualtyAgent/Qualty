import Anthropic from "@anthropic-ai/sdk";
import { TwitterAnalysis } from "./types";

const SOCIALDATA_API = "https://api.socialdata.tools";
const SOCIALDATA_KEY = process.env.SOCIALDATA_API_KEY || "";
const MAX_TWEETS = 10;

const anthropic = new Anthropic();

function extractHandle(twitterUrl: string): string | null {
  // Handle full URLs like https://x.com/handle or https://twitter.com/handle
  const match = twitterUrl.match(
    /(?:https?:\/\/)?(?:x|twitter)\.com\/(@?[\w]+)/i
  );
  if (match) return match[1].replace(/^@/, "");

  // Handle bare @handle or handle
  const clean = twitterUrl.trim().replace(/^@/, "");
  if (/^[\w]{1,15}$/.test(clean)) return clean;

  return null;
}

async function fetchSocialData(path: string): Promise<any> {
  const res = await fetch(`${SOCIALDATA_API}${path}`, {
    headers: {
      Authorization: `Bearer ${SOCIALDATA_KEY}`,
      Accept: "application/json",
    },
  });

  if (!res.ok) {
    throw new Error(`SocialData ${res.status}: ${path}`);
  }

  return res.json();
}

async function fetchProfile(
  handle: string
): Promise<{ id: string; bio: string; followers: number } | null> {
  try {
    const user = await fetchSocialData(
      `/twitter/user/${encodeURIComponent(handle)}`
    );
    return {
      id: user.id_str || String(user.id),
      bio: user.description || "",
      followers: user.followers_count || 0,
    };
  } catch (err: any) {
    console.error(`[Twitter] Profile fetch failed for @${handle}:`, err.message);
    return null;
  }
}

async function fetchTweets(userId: string): Promise<string[]> {
  try {
    const data = await fetchSocialData(`/twitter/user/${userId}/tweets`);
    const tweets: any[] = data.tweets || [];
    return tweets
      .slice(0, MAX_TWEETS)
      .map((t: any) => t.full_text || t.text || "")
      .filter((t: string) => t.length > 0);
  } catch (err: any) {
    console.error(`[Twitter] Tweets fetch failed for ${userId}:`, err.message);
    return [];
  }
}

const SYSTEM_PROMPT = `You analyze crypto project X/Twitter accounts. Given a bio and recent tweets, assess whether this project claims real technical utility or is purely meme/hype.

Respond with JSON only, no markdown fences:
{
  "verdict": "legit" | "suspicious" | "meme",
  "confidence": <0-100>,
  "claims": ["list of specific tech/utility claims made"],
  "redFlags": ["list of red flags found"],
  "summary": "1-2 sentence assessment"
}

Verdicts:
- "legit": Makes specific, credible technical claims (SDK, protocol, smart contracts, audits, real product)
- "suspicious": Some tech claims but vague, unverifiable, or mixed with excessive hype
- "meme": Pure meme, hype, engagement farming, no real utility claims`;

async function classifyWithLLM(
  bio: string,
  tweets: string[]
): Promise<{
  verdict: "legit" | "suspicious" | "meme";
  confidence: number;
  claims: string[];
  redFlags: string[];
  summary: string;
} | null> {
  const tweetBlock = tweets
    .map((t, i) => `Tweet ${i + 1}: ${t}`)
    .join("\n\n");

  const userMessage = `Bio: ${bio}\n\nRecent tweets:\n${tweetBlock}`;

  try {
    const response = await anthropic.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 512,
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: userMessage }],
    });

    let text =
      response.content[0].type === "text" ? response.content[0].text : "";

    // Strip markdown code fences if present
    text = text.replace(/^```(?:json)?\s*\n?/i, "").replace(/\n?```\s*$/i, "").trim();

    const parsed = JSON.parse(text);

    return {
      verdict: parsed.verdict || "suspicious",
      confidence: Math.min(100, Math.max(0, parsed.confidence || 50)),
      claims: Array.isArray(parsed.claims) ? parsed.claims : [],
      redFlags: Array.isArray(parsed.redFlags) ? parsed.redFlags : [],
      summary: parsed.summary || "",
    };
  } catch (err: any) {
    console.error("[Twitter] LLM analysis failed:", err.message);
    return null;
  }
}

export async function analyzeTwitter(
  twitterUrl: string
): Promise<TwitterAnalysis | null> {
  if (!SOCIALDATA_KEY) {
    console.warn("[Twitter] SOCIALDATA_API_KEY not set, skipping analysis");
    return null;
  }

  const handle = extractHandle(twitterUrl);
  if (!handle) return null;

  const profile = await fetchProfile(handle);
  if (!profile) return null;

  const tweets = await fetchTweets(profile.id);
  if (tweets.length === 0 && !profile.bio) return null;

  const analysis = await classifyWithLLM(profile.bio, tweets);
  if (!analysis) return null;

  return {
    handle,
    bio: profile.bio,
    followers: profile.followers,
    ...analysis,
  };
}
