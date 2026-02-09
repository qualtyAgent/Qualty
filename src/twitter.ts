// ============================================
// twitter.ts — X/Twitter claim extraction
// ============================================
// This module fetches a crypto project's X/Twitter profile and recent tweets
// using the SocialData.tools API, then sends them to Claude Haiku (a fast,
// cheap AI model) to extract what the project claims to do.
//
// Flow: Twitter URL → extract handle → fetch profile → fetch tweets → AI extraction
//
// Why SocialData instead of the official X API?
// The official X API is expensive ($100+/month) and has strict rate limits.
// SocialData.tools is a third-party API that provides the same data cheaper.

// Import the Anthropic SDK — this is the official library for calling Claude AI models.
// We use it to send the bio + tweets to Claude Haiku for analysis.
import Anthropic from "@anthropic-ai/sdk";

// Import our TypeScript interface so the return type is properly typed
import { TwitterAnalysis } from "./types";

// SocialData API base URL — all their endpoints start with this
const SOCIALDATA_API = "https://api.socialdata.tools";

// Read the API key from environment variables (.env file).
// The || "" fallback means if the key isn't set, we use an empty string
// (and the analyzeTwitter function will bail out early — see below).
const SOCIALDATA_KEY = process.env.SOCIALDATA_API_KEY || "";

// How many tweets to fetch and analyze. More tweets = better analysis
// but more tokens sent to the AI = more cost. 10 is a good balance.
const MAX_TWEETS = 10;

// Create an Anthropic client instance. This reads ANTHROPIC_API_KEY
// from environment variables automatically (the SDK does this for you).
const anthropic = new Anthropic();

// ============================================
// Helper: Extract X handle from various formats
// ============================================
// Users/projects link their Twitter in many formats:
//   - "https://x.com/myproject"
//   - "https://twitter.com/myproject"
//   - "@myproject"
//   - "myproject"
// This function normalizes all of them to just "myproject".
function extractHandle(twitterUrl: string): string | null {
  // Try to match a full URL pattern first.
  // This regex breaks down:
  //   (?:https?:\/\/)?  — optional http:// or https://
  //   (?:x|twitter)     — match either "x" or "twitter"
  //   \.com\/           — followed by ".com/"
  //   (@?[\w]+)         — capture the handle (with optional @ prefix)
  // The /i flag makes it case-insensitive.
  const match = twitterUrl.match(
    /(?:https?:\/\/)?(?:x|twitter)\.com\/(@?[\w]+)/i
  );
  // If we matched a URL, return just the handle without the @ symbol
  if (match) return match[1].replace(/^@/, "");

  // If it's not a URL, try treating it as a bare handle.
  // Strip leading @ and whitespace, then check if it looks like a valid handle.
  const clean = twitterUrl.trim().replace(/^@/, "");
  // X handles are 1-15 characters, only letters, numbers, and underscores (\w)
  if (/^[\w]{1,15}$/.test(clean)) return clean;

  // If nothing worked, return null (we'll skip twitter analysis)
  return null;
}

// ============================================
// Helper: Make authenticated requests to SocialData API
// ============================================
// This is a generic function for calling any SocialData endpoint.
// It handles the authorization header and error checking.
async function fetchSocialData(path: string): Promise<any> {
  // fetch() is a built-in function that makes HTTP requests.
  // We pass the Authorization header with our API key (Bearer token format).
  const res = await fetch(`${SOCIALDATA_API}${path}`, {
    headers: {
      Authorization: `Bearer ${SOCIALDATA_KEY}`, // API key for authentication
      Accept: "application/json", // Tell the API we want JSON back
    },
  });

  // res.ok is true for HTTP status codes 200-299 (success).
  // If the API returned an error (4xx/5xx), throw so the caller can handle it.
  if (!res.ok) {
    throw new Error(`SocialData ${res.status}: ${path}`);
  }

  // Parse the response body as JSON and return it.
  // .json() returns a Promise, so we use await.
  return res.json();
}

// ============================================
// Fetch a user's X/Twitter profile
// ============================================
// Given a handle like "streamdotfun", fetch their profile data.
// Returns their user ID (needed to fetch tweets), bio, and follower count.
// Returns null if the profile doesn't exist or the API fails.
async function fetchProfile(
  handle: string
): Promise<{ id: string; bio: string; followers: number } | null> {
  try {
    // Call the SocialData user endpoint.
    // encodeURIComponent() makes the handle URL-safe (handles special characters).
    const user = await fetchSocialData(
      `/twitter/user/${encodeURIComponent(handle)}`
    );
    return {
      // The user ID is a big number — we need it as a string to fetch tweets.
      // Some responses use id_str (string), others use id (number), so we handle both.
      id: user.id_str || String(user.id),
      bio: user.description || "", // The bio/description text
      followers: user.followers_count || 0, // Number of followers
    };
  } catch (err: any) {
    // Log the error but don't crash — just return null so the check continues
    // without twitter analysis. console.error writes to the server terminal.
    console.error(`[Twitter] Profile fetch failed for @${handle}:`, err.message);
    return null;
  }
}

// ============================================
// Fetch a user's recent tweets
// ============================================
// Given a user ID, fetch their most recent tweets.
// Returns an array of tweet text strings.
async function fetchTweets(userId: string): Promise<string[]> {
  try {
    // The tweets endpoint uses the user's numeric ID, not their handle
    const data = await fetchSocialData(`/twitter/user/${userId}/tweets`);

    // The API returns { tweets: [...] }. Each tweet has full_text or text.
    const tweets: any[] = data.tweets || [];

    return tweets
      .slice(0, MAX_TWEETS) // Take only the first 10 tweets
      .map((t: any) => t.full_text || t.text || "") // Extract the text content
      .filter((t: string) => t.length > 0); // Remove any empty ones
  } catch (err: any) {
    console.error(`[Twitter] Tweets fetch failed for ${userId}:`, err.message);
    return []; // Return empty array on error — analysis will still work with just the bio
  }
}

// ============================================
// AI prompt for claim extraction
// ============================================
// This is the system prompt sent to Claude Haiku. It tells the AI
// exactly what to do and how to format its response.
// System prompts set the AI's behavior/role for the conversation.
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

// ============================================
// Send bio + tweets to Claude Haiku for claim extraction
// ============================================
// This function takes the raw bio and tweet texts, formats them
// into a prompt, sends it to Claude Haiku, and parses the JSON response.
async function extractClaims(
  bio: string,
  tweets: string[]
): Promise<string[] | null> {
  // Format tweets into a numbered list for the AI.
  // .map() transforms each tweet, .join() combines them with blank lines between.
  const tweetBlock = tweets
    .map((t, i) => `Tweet ${i + 1}: ${t}`)
    .join("\n\n");

  // Build the user message that contains all the data for the AI to analyze
  const userMessage = `Bio: ${bio}\n\nRecent tweets:\n${tweetBlock}`;

  try {
    // Call the Anthropic API to create a message (i.e., get a response from Claude).
    // This is an async operation — it sends the request to Anthropic's servers
    // and waits for the AI to generate a response.
    const response = await anthropic.messages.create({
      model: "claude-haiku-4-5-20251001", // Haiku = fastest + cheapest Claude model
      max_tokens: 512, // Maximum length of the AI's response (in tokens ≈ words)
      system: SYSTEM_PROMPT, // The system prompt defined above
      messages: [{ role: "user", content: userMessage }], // The user's message with bio + tweets
    });

    // The response contains an array of content blocks. We expect one text block.
    // response.content[0] is the first (and usually only) content block.
    let text =
      response.content[0].type === "text" ? response.content[0].text : "";

    // Sometimes the AI wraps its JSON response in markdown code fences like:
    //   ```json
    //   { "claims": [...] }
    //   ```
    // We need to strip those fences before parsing the JSON.
    // The regex /^```(?:json)?\s*\n?/i matches opening fences like "```json" or "```"
    // The second regex matches the closing "```"
    text = text.replace(/^```(?:json)?\s*\n?/i, "").replace(/\n?```\s*$/i, "").trim();

    // JSON.parse() converts the JSON string into a JavaScript object.
    // If the AI returned invalid JSON, this will throw an error (caught below).
    const parsed = JSON.parse(text);

    // Return the claims array. If the AI didn't include a claims field
    // or it's not an array, return an empty array as a safe fallback.
    return Array.isArray(parsed.claims) ? parsed.claims : [];
  } catch (err: any) {
    // If anything goes wrong (API error, invalid JSON, etc.), log and return null.
    // Returning null tells the caller "analysis failed" vs [] which means "no claims found."
    console.error("[Twitter] LLM analysis failed:", err.message);
    return null;
  }
}

// ============================================
// Main exported function: analyzeTwitter
// ============================================
// This is the function that index.ts calls. It orchestrates the entire flow:
// 1. Check if we have an API key
// 2. Extract the handle from the URL
// 3. Fetch the profile
// 4. Fetch recent tweets
// 5. Send to Claude Haiku for claim extraction
// 6. Return the combined result
//
// Returns null at any step if something fails — the app continues
// without twitter analysis rather than crashing.
export async function analyzeTwitter(
  twitterUrl: string
): Promise<TwitterAnalysis | null> {
  // If no SocialData API key is configured, skip the entire analysis.
  // This lets the app work without twitter features if the key isn't set.
  if (!SOCIALDATA_KEY) {
    console.warn("[Twitter] SOCIALDATA_API_KEY not set, skipping analysis");
    return null;
  }

  // Extract the handle from whatever format the URL is in
  const handle = extractHandle(twitterUrl);
  if (!handle) return null; // Couldn't parse the URL — skip

  // Fetch the user's profile (bio, followers, user ID)
  const profile = await fetchProfile(handle);
  if (!profile) return null; // Profile not found or API error — skip

  // Fetch their recent tweets using the user ID from the profile
  const tweets = await fetchTweets(profile.id);

  // If there's no bio AND no tweets, there's nothing to analyze
  if (tweets.length === 0 && !profile.bio) return null;

  // Send everything to Claude Haiku for claim extraction
  const claims = await extractClaims(profile.bio, tweets);
  if (!claims) return null; // LLM call failed — skip

  // Return the complete analysis object matching our TwitterAnalysis interface
  return {
    handle, // The X handle (e.g. "streamdotfun")
    bio: profile.bio, // Their bio text
    followers: profile.followers, // Follower count
    claims, // Array of extracted claims from the AI
  };
}
