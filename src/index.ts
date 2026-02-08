import express from "express";
import path from "path";
import { runTier1 } from "./filter";

const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3000;

const app = express();
app.use(express.static(path.join(__dirname, "../public")));

app.get("/api/check/:mint", async (req, res) => {
  const mint = req.params.mint;

  try {
    const pumpRes = await fetch(
      `https://frontend-api-v3.pump.fun/coins/${encodeURIComponent(mint)}`
    );

    if (!pumpRes.ok) {
      res.json({ error: "Token not found on pump.fun" });
      return;
    }

    const contentType = pumpRes.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      res.json({ error: "Token not found on pump.fun" });
      return;
    }

    const coin: any = await pumpRes.json();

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

    const tier1 = runTier1(token.website);

    res.json({ token, tier1 });
  } catch (err: any) {
    console.error(`[API] Check error for ${mint}:`, err.message);
    res.status(500).json({ error: "Failed to check token" });
  }
});

app.listen(PORT, () => {
  console.log(`[Server] Running on http://localhost:${PORT}`);
});
