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
// Import our claim verification function from verify.ts.
// This uses an AI browser agent to visit the project's website
// and check whether the claims from X/Twitter are actually true.
const verify_1 = require("./verify");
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
    const pair = pairs.reduce((best, p) => (p.liquidity?.usd || 0) > (best.liquidity?.usd || 0) ? p : best);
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
    // Wrap everything in try/catch so server errors return a clean JSON error
    // instead of crashing the entire server.
    try {
        // Step 1: Fetch token metadata from DexScreener
        const token = await fetchFromDexScreener(chain, address);
        // If DexScreener doesn't know this token, return an error.
        // res.json() sends a JSON response back to the browser.
        if (!token) {
            res.json({ error: "Token not found" });
            return; // Stop here — don't continue to tier1/twitter checks
        }
        // Step 2: Run domain quality check on the token's website.
        // Only run if the token actually has a website linked.
        // The ternary (? :) returns null if there's no website.
        const tier1 = token.website ? (0, domainCheck_1.runTier1)(token.website) : null;
        // Step 3: Run X/Twitter analysis if the token has a linked twitter account.
        // token.twitter is an empty string "" if not set, which is falsy in JavaScript,
        // so this correctly skips analysis when there's no twitter.
        // await means we wait for the full analysis (API calls + AI) to complete.
        const twitterAnalysis = token.twitter
            ? await (0, xCheck_1.analyzeTwitter)(token.twitter)
            : null;
        // Step 4: Verify claims by visiting the project's website with an AI browser agent.
        // We only run verification when ALL three conditions are met:
        //   1. There are claims to verify (twitter analysis found concrete claims)
        //   2. The token has a website we can visit
        //   3. The website passed the tier1 check (no point visiting a social link or linktree)
        //
        // If any condition is false, verification is null and the card won't show.
        // The ?. (optional chaining) safely handles cases where twitterAnalysis is null.
        // Log each condition so we can debug why verification might be skipped
        console.log(`[Verify] Conditions check:`, {
            hasClaims: !!(twitterAnalysis?.claims?.length),
            claimsCount: twitterAnalysis?.claims?.length ?? 0,
            hasWebsite: !!token.website,
            website: token.website,
            tier1Passed: !!tier1?.passed,
        });
        const shouldVerify = twitterAnalysis?.claims?.length && // Has claims?
            twitterAnalysis.claims.length > 0 &&
            token.website && // Has a website?
            tier1?.passed; // Website passed domain check?
        // Run the browser agent if conditions are met, otherwise null.
        // verifyClaims() launches a headless browser, navigates the site,
        // and uses Claude Haiku (vision + tool_use) to check each claim.
        const verification = shouldVerify
            ? await (0, verify_1.verifyClaims)(twitterAnalysis.claims, token.website)
            : null;
        // Step 5: Send the complete response back to the browser as JSON.
        // The spread operator (...) conditionally adds the error field:
        //   - If token has no website: adds { error: "No website linked" }
        //   - If token has a website: adds nothing (spreading false is a no-op)
        res.json({
            token, // All the token metadata
            tier1, // Domain check result (or null if no website)
            twitter: twitterAnalysis, // X analysis (or null if no twitter/API key)
            verification, // Claim verification results (or null if conditions not met)
            ...((!token.website) && { error: "No website linked" }),
        });
    }
    catch (err) {
        // If anything throws an unexpected error, log it and return a generic error.
        // This prevents the server from crashing on unexpected API failures.
        console.error(`[API] Check error for ${address}:`, err.message);
        res.status(500).json({ error: "Failed to check token" });
        // res.status(500) sets the HTTP status code to 500 (Internal Server Error)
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
