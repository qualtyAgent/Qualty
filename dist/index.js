"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const express_1 = __importDefault(require("express"));
const path_1 = __importDefault(require("path"));
const filter_1 = require("./filter");
const twitter_1 = require("./twitter");
const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3000;
const DEXSCREENER_API = "https://api.dexscreener.com/tokens/v1";
function detectChain(address) {
    if (address.startsWith("0x") || address.startsWith("0X"))
        return "base";
    return "solana";
}
async function fetchFromDexScreener(chain, address) {
    const res = await fetch(`${DEXSCREENER_API}/${chain}/${encodeURIComponent(address)}`);
    if (!res.ok)
        return null;
    const pairs = (await res.json());
    if (!Array.isArray(pairs) || pairs.length === 0)
        return null;
    // Pick highest-liquidity pair
    const pair = pairs.reduce((best, p) => (p.liquidity?.usd || 0) > (best.liquidity?.usd || 0) ? p : best);
    const info = pair.info || {};
    const websites = info.websites || [];
    const socials = info.socials || [];
    const mainWebsite = websites.find((w) => w.label === "Website")?.url ||
        websites[0]?.url ||
        "";
    const twitter = socials.find((s) => s.type === "twitter")?.url || "";
    const telegram = socials.find((s) => s.type === "telegram")?.url || "";
    return {
        address: pair.baseToken.address,
        chain,
        name: pair.baseToken.name || "Unknown",
        symbol: pair.baseToken.symbol || "???",
        image: info.imageUrl || "",
        website: mainWebsite,
        websites,
        twitter,
        telegram,
        marketCap: pair.marketCap || pair.fdv || 0,
        liquidity: pair.liquidity?.usd || 0,
        dexUrl: pair.url || "",
    };
}
const app = (0, express_1.default)();
app.use(express_1.default.static(path_1.default.join(__dirname, "../public"), {
    etag: false,
    maxAge: 0,
    setHeaders: (res) => {
        res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    },
}));
app.get("/api/check/:address", async (req, res) => {
    const address = req.params.address;
    const chain = detectChain(address);
    try {
        const token = await fetchFromDexScreener(chain, address);
        if (!token) {
            res.json({ error: "Token not found" });
            return;
        }
        const tier1 = token.website ? (0, filter_1.runTier1)(token.website) : null;
        // Run twitter analysis in parallel with response assembly
        const twitterAnalysis = token.twitter
            ? await (0, twitter_1.analyzeTwitter)(token.twitter)
            : null;
        res.json({
            token,
            tier1,
            twitter: twitterAnalysis,
            ...((!token.website) && { error: "No website linked" }),
        });
    }
    catch (err) {
        console.error(`[API] Check error for ${address}:`, err.message);
        res.status(500).json({ error: "Failed to check token" });
    }
});
app.listen(PORT, () => {
    console.log(`[Server] Running on http://localhost:${PORT}`);
});
