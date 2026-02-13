"use strict";
// ============================================
// index.ts — Main server entry point
// ============================================
// This is the file that runs when you do `npm run dev`. It:
// 1. Starts an Express web server
// 2. Serves the React frontend from dist/client/ (production build)
// 3. Provides a single API endpoint: GET /api/check/:address
//
// When a user checks a token, this file:
// - Detects whether it's a Solana or Base token
// - Fetches token metadata from DexScreener
// - Runs the domain quality check (tier 1)
// - Runs X/Twitter claim extraction (if the token has a linked twitter)
// - Returns everything as JSON to the frontend
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
// Load environment variables from the .env file FIRST, before anything else.
// This reads .env and puts the values into process.env so other modules
// (like twitter.ts) can access SOCIALDATA_API_KEY and ANTHROPIC_API_KEY.
// The "dotenv/config" import does this automatically on import.
require("dotenv/config");
// Express is a web framework for Node.js. It handles HTTP requests,
// routing (which URL goes to which function), and serving files.
const express_1 = __importDefault(require("express"));
// path is a built-in Node.js module for working with file paths.
// We use it to construct the absolute path to the dist/client/ folder.
const path_1 = __importDefault(require("path"));
// Import our domain classification function from filter.ts
const domainCheck_1 = require("./domainCheck");
// Import our X/Twitter analysis function from twitter.ts
const xCheck_1 = require("./xCheck");
// Import browser agent verification functions.
// These are used ONLY by the test-verify endpoint — the main check
// endpoint no longer auto-runs browser verification.
const browserAgent_1 = require("./browserAgent");
const browserAgent2_1 = require("./browserAgent2");
// v3: Multi-agent team with learning (Strategist → Investigator → Judge + Opus Advisor)
const browserAgent3_1 = require("./browserAgent3");
// Import the browser cleanup function — called on server shutdown
// to properly close the Chromium process and free system resources.
const browser_1 = require("./browser");
// Server port — read from environment variable or default to 3000.
// parseInt() converts the string "3000" to the number 3000.
// The ternary (? :) checks if PORT is set; if not, uses 3000.
const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3000;
// DexScreener API base URL. DexScreener is a multi-chain DEX aggregator
// that provides token metadata, prices, liquidity data, and social links.
// Their API is free and doesn't require an API key.
const DEXSCREENER_API = "https://api.dexscreener.com/tokens/v1";
// ============================================
// X/Twitter URL detection
// ============================================
// Check if the user input is an X/Twitter URL instead of a token address.
// Matches patterns like https://x.com/handle, twitter.com/handle, x.com/handle
function isTwitterUrl(input) {
    return /^(https?:\/\/)?(www\.)?(x|twitter)\.com\/[\w]+/i.test(input);
}
// Extract a display handle from an X URL (e.g. "https://x.com/zaaborofficial" → "@zaaborofficial").
// Returns the raw input if it doesn't match a known pattern.
function extractDisplayHandle(input) {
    const match = input.match(/(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/(@?[\w]+)/i);
    if (match)
        return "@" + match[1].replace(/^@/, "");
    return input;
}
// ============================================
// Chain detection
// ============================================
// Determine which blockchain a token is on based on its address format.
// This is a simple heuristic:
// - EVM addresses (Ethereum, Base, etc.) start with "0x" and are 42 chars
// - Solana addresses are base58-encoded and don't start with "0x"
function detectChain(address) {
    // .startsWith() checks if the string begins with the given prefix.
    // We check both "0x" (lowercase) and "0X" (uppercase) to be safe.
    if (address.startsWith("0x") || address.startsWith("0X"))
        return "base";
    return "solana";
}
// ============================================
// Fetch token data from DexScreener
// ============================================
// Given a chain and address, fetch all trading pair data from DexScreener.
// A single token can have multiple trading pairs (e.g. TOKEN/SOL, TOKEN/USDC).
// We pick the pair with the highest liquidity since it's the most relevant.
// Returns null if the token isn't found or the API call fails.
async function fetchFromDexScreener(chain, address) {
    // Make an HTTP GET request to the DexScreener API.
    // encodeURIComponent() makes the address URL-safe (handles special chars).
    // Template literals (`backtick strings`) let us embed variables with ${}.
    const res = await fetch(`${DEXSCREENER_API}/${chain}/${encodeURIComponent(address)}`);
    // If the API returned an error (e.g. 404 not found), return null
    if (!res.ok)
        return null;
    // Parse the JSON response. DexScreener returns an array of trading pairs.
    // "as any[]" is a TypeScript type assertion — we're telling TypeScript
    // "trust me, this is an array" since the API response type is unknown.
    const pairs = (await res.json());
    // If the response isn't an array or is empty, the token wasn't found
    if (!Array.isArray(pairs) || pairs.length === 0)
        return null;
    // Pick the pair with the highest liquidity (most $ in the trading pool).
    // .reduce() iterates through the array, keeping track of the "best" item.
    // For each pair `p`, we compare its liquidity to the current best.
    // The || 0 fallback handles cases where liquidity data is missing.
    const pair = pairs.reduce((best, p) => ((p.liquidity?.usd || 0) > (best.liquidity?.usd || 0) ? p : best));
    // Guard against malformed DexScreener responses — some pairs may be missing
    // the baseToken field entirely. Without this check, accessing pair.baseToken.address
    // below would throw a TypeError and crash the request handler.
    if (!pair.baseToken)
        return null;
    // Extract social/website info from the pair data.
    // DexScreener puts this in pair.info which may or may not exist.
    const info = pair.info || {};
    // websites is an array like [{ url: "https://mysite.com", label: "Website" }]
    const websites = info.websites || [];
    // socials is an array like [{ url: "https://x.com/handle", type: "twitter" }]
    const socials = info.socials || [];
    // Find the main website — prefer one labeled "Website", fall back to the first one.
    // The ?. (optional chaining) safely handles the case where .find() returns undefined.
    const mainWebsite = websites.find((w) => w.label === "Website")?.url || // Try to find one labeled "Website"
        websites[0]?.url || // Fall back to the first website in the list
        ""; // If no websites at all, empty string
    // Find twitter and telegram URLs from the socials array
    const twitter = socials.find((s) => s.type === "twitter")?.url || "";
    const telegram = socials.find((s) => s.type === "telegram")?.url || "";
    // Build and return our Token object with all the data we need.
    // This matches the Token interface defined in types.ts.
    return {
        address: pair.baseToken.address, // The token's contract address
        chain, // "solana" or "base"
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
// ============================================
// Create and configure the Express app
// ============================================
// express() creates a new Express application instance
const app = (0, express_1.default)();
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
app.use(express_1.default.static(path_1.default.join(__dirname, "client"), {
    etag: false,
    maxAge: 0,
    setHeaders: (res) => {
        res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    },
}));
// Parse JSON request bodies (needed for POST /api/test-verify)
app.use(express_1.default.json());
// ============================================
// API endpoint: POST /api/test-verify
// ============================================
// Temporary testing endpoint for the browser verification agent.
// Accepts a website URL and an array of claim verification instructions,
// then runs verifyClaims() directly — bypassing the full token check pipeline.
// Streams SSE progress logs just like /api/check.
app.post("/api/test-verify", async (req, res) => {
    const { url, claims, version } = req.body;
    if (!url || !Array.isArray(claims) || claims.length === 0) {
        res.status(400).json({ error: "url and claims[] required" });
        return;
    }
    const agentVersion = version || "v1";
    // SSE setup (same pattern as /api/check)
    res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
    });
    let closed = false;
    res.on("close", () => {
        closed = true;
    });
    const sendLog = (message) => {
        if (closed)
            return;
        res.write(`data: ${JSON.stringify({ type: "log", message })}\n\n`);
    };
    const sendResult = (data) => {
        if (closed)
            return;
        res.write(`data: ${JSON.stringify({ type: "result", data })}\n\n`);
        res.end();
        closed = true;
    };
    try {
        // Accept claims in two formats:
        // 1. Array of strings (manual entry): ["Buy bot widget", "Token swap"]
        //    → both claim and verify are set to the same string
        // 2. Array of objects (from X claims): [{ claim: "Buy bot", verify: "Click 'Buy Bot' in nav..." }]
        //    → preserves the Sonnet-generated navigation hints for the browser agent
        const structured = claims.map((c) => typeof c === "string" ? { claim: c, verify: c } : { claim: c.claim, verify: c.verify || c.claim });
        sendLog(`Testing ${claims.length} claim(s) against ${url} [${agentVersion}]`);
        if (agentVersion === "both") {
            sendLog("Running v1 and v2 in parallel...");
            const [s1, s2] = await Promise.allSettled([(0, browserAgent_1.verifyClaims)(structured, url), (0, browserAgent2_1.verifyClaims)(structured, url)]);
            const r1 = s1.status === "fulfilled" ? s1.value : null;
            const r2 = s2.status === "fulfilled" ? s2.value : null;
            if (r1)
                sendLog(`v1: ${r1.stepsUsed} steps, ${(r1.totalTimeMs / 1000).toFixed(1)}s, $${(r1.apiCost || 0).toFixed(4)}`);
            else
                sendLog(`v1 failed: ${s1.status === "rejected" ? s1.reason?.message || "unknown error" : "unknown"}`);
            if (r2)
                sendLog(`v2: ${r2.stepsUsed} steps, ${(r2.totalTimeMs / 1000).toFixed(1)}s, $${(r2.apiCost || 0).toFixed(4)}`);
            else
                sendLog(`v2 failed: ${s2.status === "rejected" ? s2.reason?.message || "unknown error" : "unknown"}`);
            sendResult({
                ...(r1 && { v1: { verification: r1 } }),
                ...(r2 && { v2: { verification: r2 } }),
                ...(!r1 && !r2 && { error: "Both versions failed" }),
            });
        }
        else {
            // Pick the right verification function based on version
            const fn = agentVersion === "v3" ? browserAgent3_1.verifyClaims : agentVersion === "v2" ? browserAgent2_1.verifyClaims : browserAgent_1.verifyClaims;
            const verification = await fn(structured, url);
            sendLog(`Done: ${verification.verified.length} claims in ${verification.stepsUsed} steps (${(verification.totalTimeMs / 1000).toFixed(1)}s, $${(verification.apiCost || 0).toFixed(4)})`);
            sendResult({ verification });
        }
    }
    catch (err) {
        console.error("[API] Test verify error:", err.message);
        sendLog(`Error: ${err.message}`);
        sendResult({ error: err.message });
    }
});
// ============================================
// API endpoint: GET /api/check/:address
// ============================================
// This is the main (and only) API endpoint.
// :address is a URL parameter — whatever the user types after /api/check/
// becomes available as req.params.address.
//
// Example: GET /api/check/2EYvskXTncMS11vejJcWHh8fPaCFy6bzDcVnmofEpump
//   → req.params.address = "2EYvskXTncMS11vejJcWHh8fPaCFy6bzDcVnmofEpump"
//
// The async keyword means this function can use await for async operations.
app.get("/api/check/:address", async (req, res) => {
    // Extract the address from the URL
    const address = req.params.address;
    // Detect which chain based on address format
    const chain = detectChain(address);
    // ============================================
    // SSE (Server-Sent Events) setup
    // ============================================
    // Instead of returning one big JSON response at the end, we stream progress
    // events to the frontend as each step completes. This lets the UI show a
    // live log of what's happening (profile fetch, tweet fetch, LLM calls, etc.)
    //
    // SSE format: each message is "data: {json}\n\n" — the browser's EventSource
    // or a fetch reader can parse these as they arrive.
    res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
    });
    // Track whether the response has been closed. Once sendResult is called
    // or the client disconnects, we must not write to the stream anymore —
    // doing so would throw ERR_STREAM_WRITE_AFTER_END and crash the handler.
    let closed = false;
    res.on("close", () => {
        closed = true;
    });
    // Helper to send a log event to the frontend.
    // Each log is a JSON object with type:"log" and the message string.
    // Silently skips if the connection is already closed (client navigated away).
    const sendLog = (message) => {
        if (closed)
            return;
        res.write(`data: ${JSON.stringify({ type: "log", message })}\n\n`);
    };
    // Helper to send the final result and close the connection.
    const sendResult = (data) => {
        if (closed)
            return;
        res.write(`data: ${JSON.stringify({ type: "result", data })}\n\n`);
        res.end();
        closed = true;
    };
    // Wrap everything in try/catch so server errors return a clean error event
    // instead of leaving the SSE connection hanging.
    try {
        // === X/Twitter URL shortcut ===
        // If the user pasted an X link instead of a token address, skip DexScreener
        // and go directly to claim extraction. Build a stub Token for the UI.
        if (isTwitterUrl(address)) {
            const handle = extractDisplayHandle(address);
            sendLog(`Detected X link — extracting claims for ${handle}`);
            const twitterAnalysis = await (0, xCheck_1.analyzeTwitter)(address, sendLog);
            // Build a minimal stub token so the frontend can render without errors
            const stubToken = {
                address: handle,
                chain: "x",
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
        // Step 1: Fetch token metadata from DexScreener
        sendLog(`Detecting chain: ${chain}`);
        sendLog("Fetching token from DexScreener...");
        const token = await fetchFromDexScreener(chain, address);
        // If DexScreener doesn't know this token, send error and close.
        if (!token) {
            sendResult({ error: "Token not found" });
            return;
        }
        sendLog(`Found: ${token.name} ($${token.symbol})`);
        // Step 2: Run domain quality check on the token's website.
        const tier1 = token.website ? (0, domainCheck_1.runTier1)(token.website) : null;
        if (tier1) {
            sendLog(`Domain check: ${tier1.passed ? tier1.domainType : tier1.reason}`);
        }
        else {
            sendLog("No website linked — skipping domain check");
        }
        // Step 3: Run X/Twitter analysis if the token has a linked twitter account.
        // Pass sendLog so analyzeTwitter can stream progress updates to the frontend.
        let twitterAnalysis = null;
        if (token.twitter) {
            twitterAnalysis = await (0, xCheck_1.analyzeTwitter)(token.twitter, sendLog);
        }
        else {
            sendLog("No X/Twitter linked — skipping claim extraction");
        }
        // Step 4: Send the complete result as the final SSE event.
        // Browser verification is NOT run here — use the separate
        // "Test Browser Agent" UI to run browser agents independently.
        sendLog("Done!");
        sendResult({
            token,
            tier1,
            twitter: twitterAnalysis,
            ...(!token.website && { error: "No website linked" }),
        });
    }
    catch (err) {
        console.error(`[API] Check error for ${address}:`, err.message);
        sendLog(`Error: ${err.message}`);
        sendResult({ error: "Failed to check token" });
    }
});
// ============================================
// Start the server
// ============================================
// app.listen() starts the HTTP server on the specified port.
// The callback function runs once the server is ready to accept connections.
app.listen(PORT, () => {
    console.log(`[Server] Running on http://localhost:${PORT}`);
});
// ============================================
// Graceful shutdown — clean up Chromium on exit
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
    await (0, browser_1.closeBrowser)(); // Close the Chromium browser if it's running
    process.exit(0); // Exit with code 0 (success)
};
process.on("SIGINT", shutdown); // Handle Ctrl+C
process.on("SIGTERM", shutdown); // Handle process kill
