import "dotenv/config";
import express from "express";
import path from "path";
import { runTier1 } from "./filter";
import { analyzeTwitter } from "./twitter";
import { Token } from "./types";

const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3000;
const DEXSCREENER_API = "https://api.dexscreener.com/tokens/v1";

function detectChain(address: string): string {
  if (address.startsWith("0x") || address.startsWith("0X")) return "base";
  return "solana";
}

async function fetchFromDexScreener(
  chain: string,
  address: string
): Promise<Token | null> {
  const res = await fetch(
    `${DEXSCREENER_API}/${chain}/${encodeURIComponent(address)}`
  );

  if (!res.ok) return null;

  const pairs = (await res.json()) as any[];
  if (!Array.isArray(pairs) || pairs.length === 0) return null;

  // Pick highest-liquidity pair
  const pair = pairs.reduce((best, p) =>
    (p.liquidity?.usd || 0) > (best.liquidity?.usd || 0) ? p : best
  );

  const info = pair.info || {};
  const websites: { url: string; label: string }[] = info.websites || [];
  const socials: { url: string; type: string }[] = info.socials || [];

  const mainWebsite =
    websites.find((w: any) => w.label === "Website")?.url ||
    websites[0]?.url ||
    "";

  const twitter = socials.find((s: any) => s.type === "twitter")?.url || "";
  const telegram = socials.find((s: any) => s.type === "telegram")?.url || "";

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

const app = express();
app.use(express.static(path.join(__dirname, "../public"), {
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

    const tier1 = token.website ? runTier1(token.website) : null;

    // Run twitter analysis in parallel with response assembly
    const twitterAnalysis = token.twitter
      ? await analyzeTwitter(token.twitter)
      : null;

    res.json({
      token,
      tier1,
      twitter: twitterAnalysis,
      ...((!token.website) && { error: "No website linked" }),
    });
  } catch (err: any) {
    console.error(`[API] Check error for ${address}:`, err.message);
    res.status(500).json({ error: "Failed to check token" });
  }
});

app.listen(PORT, () => {
  console.log(`[Server] Running on http://localhost:${PORT}`);
});
