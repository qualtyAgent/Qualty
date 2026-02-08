"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const path_1 = __importDefault(require("path"));
const filter_1 = require("./filter");
const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3000;
const app = (0, express_1.default)();
app.use(express_1.default.static(path_1.default.join(__dirname, "../public")));
app.get("/api/check/:mint", async (req, res) => {
    const mint = req.params.mint;
    try {
        const pumpRes = await fetch(`https://frontend-api-v3.pump.fun/coins/${encodeURIComponent(mint)}`);
        if (!pumpRes.ok) {
            res.json({ error: "Token not found on pump.fun" });
            return;
        }
        const contentType = pumpRes.headers.get("content-type") || "";
        if (!contentType.includes("application/json")) {
            res.json({ error: "Token not found on pump.fun" });
            return;
        }
        const coin = await pumpRes.json();
        const token = {
            mint: coin.mint || mint,
            name: coin.name || "Unknown",
            symbol: coin.symbol || "???",
            description: coin.description || "",
            image: coin.image_uri || coin.image || "",
            website: coin.website || "",
            twitter: coin.twitter || "",
            telegram: coin.telegram || "",
            creator: coin.creator || "",
            marketCapSol: coin.market_cap ?? 0,
        };
        if (!token.website) {
            res.json({ error: "No website linked to this token" });
            return;
        }
        const tier1 = (0, filter_1.runTier1)(token.website);
        res.json({ token, tier1 });
    }
    catch (err) {
        console.error(`[API] Check error for ${mint}:`, err.message);
        res.status(500).json({ error: "Failed to check token" });
    }
});
app.listen(PORT, () => {
    console.log(`[Server] Running on http://localhost:${PORT}`);
});
