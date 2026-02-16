// ============================================
// index.ts — Main server entry point
// ============================================
// This is the file that runs when you do `npm run dev`. It:
// 1. Starts an Express web server on port 3000
// 2. Serves the React frontend from dist/client/ (production build)
// 3. Provides two API endpoints:
//    - GET  /api/check/:address   — main token check pipeline
//    - POST /api/test-verify      — isolated browser agent testing
//
// LarpScan is Solana-only — every address is treated as a Solana token.
//
// The file is organized top-to-bottom in execution order:
//   Imports → Constants → Express setup → SSE helper → Pipeline helpers →
//   Main route → Test route → Server startup → Shutdown
//
// When a user checks a token, the main route runs this pipeline:
//   1. Fetch token metadata from DexScreener (Solana), fallback to pump.fun
//   2. Run domain quality check
//   3. Run X/Twitter claim extraction
//   4. Return everything as JSON via SSE stream

// ============================================
// 1. Imports
// ============================================

// Load environment variables from the .env file FIRST, before anything else.
// This reads .env and puts the values into process.env so other modules
// (like xCheck.ts) can access SOCIALDATA_API_KEY and ANTHROPIC_API_KEY.
// We use dotenv.config() with an explicit path so it works regardless of
// where the process is started from (backend/ in dev, repo root in prod).
// __dirname at runtime = dist/ (compiled output), so ../backend/.env points to backend/.env.
import dotenv from "dotenv";
import path from "path";
dotenv.config({ path: path.resolve(__dirname, "..", "backend", ".env") });

// Express is a web framework for Node.js. It handles HTTP requests,
// routing (which URL goes to which function), and serving files.
import express from "express";

// Import our domain classification function from domainCheck.ts.
// runTier1() checks if a website domain is a real custom domain,
// a developer platform, or junk (social link / link aggregator / free builder).
import { runTier1 } from "./domainCheck";

// Import our X/Twitter analysis function from twitterAgent/.
// analyzeTwitter() fetches tweets via SocialData API, then uses Claude Sonnet
// to extract structured utility claims from the tweets.
import { analyzeTwitter } from "./twitterAgent";

// Import the browser verification agent.
// Used ONLY by the test-verify endpoint — the main check endpoint
// does NOT run browser verification automatically.
import { verifyClaims } from "./browserAgent/index";

// Import the browser cleanup function — called on server shutdown
// to properly close the Chromium process and free system resources.
import { closeBrowser } from "./browser";

// Import types for TypeScript type checking
import { Token, VerifyClaim } from "./types";

// ============================================
// 2. Constants
// ============================================

// Server port — read from environment variable or default to 3000.
// parseInt() converts the string "3000" to the number 3000.
// The ternary (? :) checks if PORT is set; if not, uses 3000.
const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3000;

// DexScreener API base URL. DexScreener is a multi-chain DEX aggregator
// that provides token metadata, prices, liquidity data, and social links.
// Their API is free and doesn't require an API key.
const DEXSCREENER_API = "https://api.dexscreener.com/tokens/v1";

// pump.fun API base URL. pump.fun is a Solana token launchpad.
// When DexScreener doesn't have social links (twitter, website) for a Solana token,
// we fall back to pump.fun's API which often has them since creators set them at launch.
// No API key required — just needs origin and user-agent headers.
const PUMPFUN_API = "https://frontend-api-v3.pump.fun/coins-v2";

// ============================================
// 3. Express app setup
// ============================================

// express() creates a new Express application instance
const app = express();

// Serve static files from the dist/client/ folder (Vite's build output).
// In production, `npm run build` compiles the React app into dist/client/.
// Express serves these files so the React frontend loads when you visit /.
//
// path.join(__dirname, "client") constructs the absolute path.
// __dirname is the directory where THIS compiled file lives (dist/),
// so "client" points to the dist/client/ subfolder next to it.
//
// The second argument configures caching behavior:
//   etag: false — disable entity tags (a caching mechanism)
//   maxAge: 0 — tell browsers not to cache files
//   Cache-Control header — explicitly tell browsers to always re-fetch
// We do this to ensure users always get the latest frontend build.
app.use(
  express.static(path.join(__dirname, "client"), {
    etag: false,
    maxAge: 0,
    setHeaders: (res) => {
      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    },
  }),
);

// Parse JSON request bodies (needed for POST /api/test-verify)
app.use(express.json());

// ============================================
// 4. SSE helper — Server-Sent Events setup
// ============================================
// Both route handlers stream progress events to the frontend using SSE
// (Server-Sent Events). Instead of returning one big JSON response at the end,
// we send live updates as each step completes, so the UI can show a progress log.
//
// SSE format: each message is "data: {json}\n\n" — the browser's fetch reader
// can parse these as they arrive in real-time.
//
// This helper sets up the SSE headers and returns two functions:
//   sendLog(message)  — sends a progress line to the frontend
//   sendResult(data)  — sends the final result and closes the connection
function setupSSE(res: express.Response) {
  // Set HTTP headers for SSE streaming
  res.writeHead(200, {
    "Content-Type": "text/event-stream", // Tell the browser this is an event stream
    "Cache-Control": "no-cache", // Don't cache streaming responses
    Connection: "keep-alive", // Keep the connection open for events
  });

  // Track whether the response has been closed. Once sendResult is called
  // or the client disconnects, we must not write to the stream anymore —
  // doing so would throw ERR_STREAM_WRITE_AFTER_END and crash the handler.
  let closed = false;
  res.on("close", () => {
    closed = true;
  });

  // Send a progress log event to the frontend.
  // Each log is a JSON object with type:"log" and the message string.
  // Silently skips if the connection is already closed (client navigated away).
  const sendLog = (message: string) => {
    if (closed) return;
    res.write(`data: ${JSON.stringify({ type: "log", message })}\n\n`);
  };

  // Send the final result and close the connection.
  // After this, no more events can be sent on this response.
  const sendResult = (data: any) => {
    if (closed) return;
    res.write(`data: ${JSON.stringify({ type: "result", data })}\n\n`);
    res.end();
    closed = true;
  };

  return { sendLog, sendResult };
}

// ============================================
// 5. Pipeline helpers (in the order the main route calls them)
// ============================================

// --- 5a. X/Twitter URL detection ---
// Check if the user input is an X/Twitter URL instead of a token address.
// Matches patterns like https://x.com/handle, twitter.com/handle, x.com/handle
function isTwitterUrl(input: string): boolean {
  return /^(https?:\/\/)?(www\.)?(x|twitter)\.com\/[\w]+/i.test(input);
}

// Extract a display handle from an X URL (e.g. "https://x.com/zaaborofficial" → "@zaaborofficial").
// Returns the raw input if it doesn't match a known pattern.
function extractDisplayHandle(input: string): string {
  const match = input.match(/(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/(@?[\w]+)/i);
  if (match) return "@" + match[1].replace(/^@/, "");
  return input;
}

// --- 5b. Fetch token data from DexScreener ---
// Given a Solana token address, fetch all trading pair data from DexScreener.
// A single token can have multiple trading pairs (e.g. TOKEN/SOL, TOKEN/USDC).
// We pick the pair with the highest liquidity since it's the most relevant.
// Returns null if the token isn't found or the API call fails.
async function fetchFromDexScreener(address: string): Promise<Token | null> {
  // Make an HTTP GET request to the DexScreener API.
  // We always use "solana" as the chain — LarpScan is Solana-only.
  // encodeURIComponent() makes the address URL-safe (handles special chars).
  // Template literals (`backtick strings`) let us embed variables with ${}.
  const res = await fetch(`${DEXSCREENER_API}/solana/${encodeURIComponent(address)}`);

  // If the API returned an error (e.g. 404 not found), return null
  if (!res.ok) return null;

  // Parse the JSON response. DexScreener returns an array of trading pairs.
  // "as any[]" is a TypeScript type assertion — we're telling TypeScript
  // "trust me, this is an array" since the API response type is unknown.
  const pairs = (await res.json()) as any[];

  // If the response isn't an array or is empty, the token wasn't found
  if (!Array.isArray(pairs) || pairs.length === 0) return null;

  // Pick the pair with the highest liquidity (most $ in the trading pool).
  // .reduce() iterates through the array, keeping track of the "best" item.
  // For each pair `p`, we compare its liquidity to the current best.
  // The || 0 fallback handles cases where liquidity data is missing.
  const pair = pairs.reduce((best, p) => ((p.liquidity?.usd || 0) > (best.liquidity?.usd || 0) ? p : best));

  // Guard against malformed DexScreener responses — some pairs may be missing
  // the baseToken field entirely. Without this check, accessing pair.baseToken.address
  // below would throw a TypeError and crash the request handler.
  if (!pair.baseToken) return null;

  // Extract social/website info from the pair data.
  // DexScreener puts this in pair.info which may or may not exist.
  const info = pair.info || {};

  // websites is an array like [{ url: "https://mysite.com", label: "Website" }]
  const websites: { url: string; label: string }[] = info.websites || [];

  // socials is an array like [{ url: "https://x.com/handle", type: "twitter" }]
  const socials: { url: string; type: string }[] = info.socials || [];

  // Find the main website — prefer one labeled "Website", fall back to the first one.
  // The ?. (optional chaining) safely handles the case where .find() returns undefined.
  const mainWebsite =
    websites.find((w: any) => w.label === "Website")?.url || // Try to find one labeled "Website"
    websites[0]?.url || // Fall back to the first website in the list
    ""; // If no websites at all, empty string

  // Find twitter and telegram URLs from the socials array
  const twitter = socials.find((s: any) => s.type === "twitter")?.url || "";
  const telegram = socials.find((s: any) => s.type === "telegram")?.url || "";

  // Build and return our Token object with all the data we need.
  // This matches the Token interface defined in types.ts.
  return {
    address: pair.baseToken.address, // The token's contract address
    name: pair.baseToken.name || "Unknown", // Token name with fallback
    symbol: pair.baseToken.symbol || "???", // Token symbol with fallback
    image: info.imageUrl || "", // Token logo URL
    website: mainWebsite, // The main website URL
    websites, // All websites (array)
    twitter, // X/Twitter URL or empty string
    telegram, // Telegram URL or empty string
    marketCap: pair.marketCap || pair.fdv || 0, // Market cap (or fully diluted valuation)
    liquidity: pair.liquidity?.usd || 0, // Liquidity in USD
    dexUrl: pair.url || "", // Direct link to this pair on DexScreener
  };
}

// --- 5d. Fetch token data from pump.fun (Solana fallback) ---
// pump.fun is a Solana token launchpad. Many new Solana tokens are launched there,
// and creators set their twitter/website links at launch time. When DexScreener
// doesn't have social links for a token (or doesn't list it at all), we try pump.fun.
//
// The pump.fun API returns a flat JSON object with fields like:
//   { mint, name, symbol, twitter, website, image_uri, usd_market_cap, ... }
//
// Key detail: the `twitter` field can sometimes be a tweet URL (e.g.
// "https://x.com/user/status/123456") instead of a profile URL. We normalize
// this by extracting the handle and rebuilding a clean profile URL.
async function fetchFromPumpFun(address: string): Promise<Token | null> {
  try {
    // AbortController lets us set a timeout on the fetch request.
    // If pump.fun doesn't respond within 5 seconds, we abort and return null
    // rather than blocking the whole request for too long.
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    const res = await fetch(`${PUMPFUN_API}/${encodeURIComponent(address)}`, {
      headers: {
        Accept: "application/json",
        // pump.fun requires these headers — without them the API may reject the request
        Origin: "https://pump.fun",
        "User-Agent": "Mozilla/5.0 (compatible; LarpScan/1.0)",
      },
      signal: controller.signal,
    });

    // Clear the timeout once we get a response (whether success or error)
    clearTimeout(timeout);

    // If the API returned an error (e.g. 404 not found), return null
    if (!res.ok) return null;

    // Parse the JSON response. pump.fun returns a single object (not an array).
    const data = (await res.json()) as any;

    // Validate that we got a real token response — check for the mint field
    // which is the token's on-chain address. If it's missing, the response
    // is probably an error or empty.
    if (!data || !data.mint) return null;

    // Normalize the twitter URL. pump.fun's twitter field can be:
    //   1. A profile URL: "https://x.com/launchonburst" → use as-is
    //   2. A tweet URL: "https://x.com/user/status/123" → extract handle → "https://x.com/user"
    //   3. Empty/missing → empty string
    let twitter = "";
    if (data.twitter) {
      // Try to extract a handle from whatever URL format we got.
      // This regex matches x.com/handle or twitter.com/handle and captures the handle part.
      const handleMatch = data.twitter.match(/(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/(@?[\w]+)/i);
      if (handleMatch) {
        // Rebuild as a clean profile URL (strips /status/... if it was a tweet link)
        const handle = handleMatch[1].replace(/^@/, "");
        twitter = `https://x.com/${handle}`;
      } else {
        // If the regex didn't match, use the raw value as-is
        twitter = data.twitter;
      }
    }

    // Build and return a Token object matching the same shape as fetchFromDexScreener.
    // Some fields aren't available from pump.fun (liquidity, dexUrl) so we default them.
    return {
      address: data.mint,
      name: data.name || "Unknown",
      symbol: data.symbol || "???",
      image: data.image_uri || "",
      website: data.website || "", // May not be present on all tokens
      websites: data.website ? [{ url: data.website, label: "Website" }] : [],
      twitter,
      telegram: "", // pump.fun doesn't provide telegram
      marketCap: data.usd_market_cap || 0,
      liquidity: 0, // Not available from pump.fun API
      dexUrl: "", // No DexScreener link since this came from pump.fun
    };
  } catch (err: any) {
    // If the request failed (timeout, network error, etc.), log it and return null.
    // This is a fallback — we don't want pump.fun errors to break the main flow.
    console.error(`[API] pump.fun fetch failed for ${address}:`, err.message);
    return null;
  }
}

// ============================================
// 6. Main route: GET /api/check/:address
// ============================================
// This is the primary API endpoint — the core of LarpScan.
// :address is a URL parameter — whatever the user types after /api/check/
// becomes available as req.params.address.
//
// Example: GET /api/check/2EYvskXTncMS11vejJcWHh8fPaCFy6bzDcVnmofEpump
//   → req.params.address = "2EYvskXTncMS11vejJcWHh8fPaCFy6bzDcVnmofEpump"
//
// Pipeline:
//   1. Check if input is an X link (shortcut to X-only analysis)
//   2. Fetch from DexScreener (Solana), fallback to pump.fun
//   3. Run domain quality check
//   4. Run X/Twitter claim extraction
//   5. Return { token, tier1, twitter } via SSE
//
// The async keyword means this function can use await for async operations.
app.get("/api/check/:address", async (req, res) => {
  // Set up SSE streaming for this response
  const { sendLog, sendResult } = setupSSE(res);

  // Extract the address from the URL
  const address = req.params.address;

  // Wrap everything in try/catch so server errors return a clean error event
  // instead of leaving the SSE connection hanging.
  try {
    // === X/Twitter URL shortcut ===
    // If the user pasted an X link instead of a token address, skip DexScreener
    // and go directly to claim extraction. Build a stub Token for the UI.
    if (isTwitterUrl(address)) {
      const handle = extractDisplayHandle(address);
      sendLog(`Detected X link — extracting claims for ${handle}`);

      const twitterAnalysis = await analyzeTwitter(address, sendLog);

      // Build a minimal stub token so the frontend can render without errors
      const stubToken: Token = {
        address: handle,
        name: handle,
        symbol: handle.replace("@", ""),
        image: "",
        website: "",
        websites: [],
        twitter: address.startsWith("http") ? address : `https://x.com/${handle.replace("@", "")}`,
        telegram: "",
        marketCap: 0,
        liquidity: 0,
        dexUrl: "",
      };

      sendLog("Done!");
      sendResult({
        token: stubToken,
        tier1: null,
        twitter: twitterAnalysis,
      });
      return;
    }

    // Step 1: Fetch token metadata from DexScreener (Solana only)
    sendLog("Fetching token from DexScreener...");
    let token = await fetchFromDexScreener(address);

    // Step 1b: pump.fun fallback.
    // If DexScreener didn't find the token at all, or found it but without
    // twitter/website links, try pump.fun as a backup data source.
    // pump.fun is a Solana token launchpad — creators set social links at launch time,
    // so it often has twitter/website even when DexScreener doesn't.
    if (!token) {
      // DexScreener doesn't know this token — try pump.fun
      sendLog("Not on DexScreener — trying pump.fun...");
      token = await fetchFromPumpFun(address);

      if (token) {
        sendLog(`Found on pump.fun: ${token.name} ($${token.symbol})`);
      }
    } else if (!token.twitter || !token.website) {
      // DexScreener has the token but is missing social links — try to fill
      // them in from pump.fun. Many creators set twitter/website on pump.fun
      // at launch time, but DexScreener may not have picked them up yet.
      const pumpData = await fetchFromPumpFun(address);

      if (pumpData) {
        // Only fill in fields that DexScreener is missing — don't overwrite
        // data that DexScreener already has, since it's usually more reliable.
        if (!token.twitter && pumpData.twitter) {
          token.twitter = pumpData.twitter;
          sendLog(`Enriched from pump.fun: found twitter @${pumpData.twitter.split("/").pop()}`);
        }
        if (!token.website && pumpData.website) {
          token.website = pumpData.website;
          token.websites = [{ url: pumpData.website, label: "Website" }];
          sendLog(`Enriched from pump.fun: found website ${pumpData.website}`);
        }
      }
    }

    // If neither DexScreener nor pump.fun found the token, send error and close.
    if (!token) {
      sendResult({ error: "Token not found" });
      return;
    }

    // Log what we found (only if we haven't already logged from pump.fun above)
    if (token.dexUrl) {
      sendLog(`Found: ${token.name} ($${token.symbol})`);
    }

    // Step 2: Run domain quality check on the token's website.
    const tier1 = token.website ? runTier1(token.website) : null;
    if (tier1) {
      sendLog(`Domain check: ${tier1.passed ? tier1.domainType : tier1.reason}`);
    } else {
      sendLog("No website linked — skipping domain check");
    }

    // Step 3: Run X/Twitter analysis if the token has a linked twitter account.
    // Pass sendLog so analyzeTwitter can stream progress updates to the frontend.
    let twitterAnalysis = null;
    if (token.twitter) {
      twitterAnalysis = await analyzeTwitter(token.twitter, sendLog);
    } else {
      sendLog("No X/Twitter linked — skipping claim extraction");
    }

    // Step 4: Send the complete result as the final SSE event.
    sendLog("Done!");
    sendResult({
      token,
      tier1,
      twitter: twitterAnalysis,
      ...(!token.website && { error: "No website linked" }),
    });
  } catch (err: any) {
    console.error(`[API] Check error for ${address}:`, err.message);
    sendLog(`Error: ${err.message}`);
    sendResult({ error: "Failed to check token" });
  }
});

// ============================================
// 7. Test route: POST /api/test-verify
// ============================================
// Testing endpoint for the browser verification agent (v3).
// Accepts a website URL and an array of claim verification instructions,
// then runs verifyClaims() directly — bypassing the full token check pipeline.
// Streams SSE progress logs just like /api/check.
//
// This endpoint is used by the "Test Browser Agent" UI in the frontend.
app.post("/api/test-verify", async (req, res) => {
  const { url, claims } = req.body;

  // Validate required fields — url must be a string, claims must be a non-empty array
  if (!url || !Array.isArray(claims) || claims.length === 0) {
    res.status(400).json({ error: "url and claims[] required" });
    return;
  }

  // Set up SSE streaming for this response
  const { sendLog, sendResult } = setupSSE(res);

  try {
    // Accept claims in two formats:
    // 1. Array of strings (manual entry): ["Buy bot widget", "Token swap"]
    //    → both claim and verify are set to the same string
    // 2. Array of objects (from X claims): [{ claim: "Buy bot", verify: "Click 'Buy Bot' in nav..." }]
    //    → preserves the Sonnet-generated navigation hints for the browser agent
    const structured: VerifyClaim[] = claims.map((c: any) =>
      typeof c === "string" ? { claim: c, verify: c } : { claim: c.claim, verify: c.verify || c.claim },
    );

    sendLog(`Testing ${structured.length} claim(s) against ${url}`);

    // Run the v3 browser agent to verify each claim against the website
    const verification = await verifyClaims(structured, url);

    sendLog(
      `Done: ${verification.verified.length} claims in ${verification.stepsUsed} steps (${(verification.totalTimeMs / 1000).toFixed(1)}s, $${(verification.apiCost || 0).toFixed(4)})`,
    );
    sendResult({ verification });
  } catch (err: any) {
    console.error("[API] Test verify error:", err.message);
    sendLog(`Error: ${err.message}`);
    sendResult({ error: err.message });
  }
});

// ============================================
// 8. Start the server
// ============================================
// app.listen() starts the HTTP server on the specified port.
// The callback function runs once the server is ready to accept connections.
app.listen(PORT, () => {
  console.log(`[Server] Running on http://localhost:${PORT}`);
});

// ============================================
// 9. Graceful shutdown — clean up Chromium on exit
// ============================================
// When the server stops (Ctrl+C in terminal or process kill), we need
// to properly close the Chromium browser process. Without this, zombie
// Chromium processes would linger and consume memory.
//
// SIGINT = Ctrl+C in terminal
// SIGTERM = process kill (e.g. from Docker, systemd, or process manager)
//
// process.on() registers an event handler for these OS signals.
// We close the browser, then call process.exit() to actually stop Node.
const shutdown = async () => {
  console.log("[Server] Shutting down...");
  await closeBrowser(); // Close the Chromium browser if it's running
  process.exit(0); // Exit with code 0 (success)
};

process.on("SIGINT", shutdown); // Handle Ctrl+C
process.on("SIGTERM", shutdown); // Handle process kill
