import Anthropic from "@anthropic-ai/sdk";
import { TwitterAnalysis } from "./types";

const SOCIALDATA_API = "https://api.socialdata.tools";
const SOCIALDATA_KEY = process.env.SOCIALDATA_API_KEY || "";
const MAX_TWEETS = 10;
const anthropic = new Anthropic();

function extractHandle(twitterUrl: string): string | null {
  const match = twitterUrl.match(
    /(?:https?:\/\/)?(?:x|twitter)\.com\/(@?[\w]+)/i
  );
  if (match) return match[1].replace(/^@/, "");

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
    console.error(`[X] Profile fetch failed for @${handle}:`, err.message);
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
    console.error(`[X] Tweets fetch failed for ${userId}:`, err.message);
    return [];
  }
}

const SYSTEM_PROMPT = `You extract claims from crypto project X/Twitter accounts. Given a bio and recent tweets, list what the project claims to do or build.

Respond with JSON only, no markdown fences:
{
  "claims": ["Project claims to do X", "Project claims to build Y"]
}

Rules:
- Each claim should be a short, factual sentence starting with "Project claims to..."
- Only include concrete claims (products, features, tech, partnerships)
- Skip hype, memes, engagement farming, price talk
- If there are no concrete claims, return an empty array`;

async function extractClaims(
  bio: string,
  tweets: string[]
): Promise<string[] | null> {
  const tweetBlock = tweets
    .map((t, i) => `Tweet ${i + 1}: ${t}`)
    .join("\n\n");

  const userMessage = `Bio: ${bio}\n\nRecent tweets:\n${tweetBlock}`;

  try {
    const response = await anthropic.messages.create({
      model: "claude-sonnet-4-5-20250929",
      max_tokens: 512,
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: userMessage }],
    });

    let text =
      response.content[0].type === "text" ? response.content[0].text : "";

    text = text.replace(/^```(?:json)?\s*\n?/i, "").replace(/\n?```\s*$/i, "").trim();

    const parsed = JSON.parse(text);
    return Array.isArray(parsed.claims) ? parsed.claims : [];
  } catch (err: any) {
    console.error("[X] LLM analysis failed:", err.message);
    return null;
  }
}

export async function analyzeTwitter(
  twitterUrl: string
): Promise<TwitterAnalysis | null> {
  if (!SOCIALDATA_KEY) {
    console.warn("[X] SOCIALDATA_API_KEY not set, skipping analysis");
    return null;
  }

  const handle = extractHandle(twitterUrl);
  if (!handle) return null;

  const profile = await fetchProfile(handle);
  if (!profile) return null;

  const tweets = await fetchTweets(profile.id);

  if (tweets.length === 0 && !profile.bio) return null;

  const claims = await extractClaims(profile.bio, tweets);
  if (!claims) return null;

  return {
    handle,
    bio: profile.bio,
    followers: profile.followers,
    claims,
  };
}
