// ============================================
// filter.ts — Domain classification (Tier 1)
// ============================================
// This is the core "larp detection" logic. When a crypto project
// links a website, we check if it's a REAL website (custom domain
// or dev platform) or just junk (social media link, link aggregator,
// or a free website builder like Wix).
//
// Why? Scam/meme tokens often list "x.com/whatever" or "linktr.ee/whatever"
// as their "website" to appear legit. A real project usually has its own domain.

// DomainType is a "union type" — it can ONLY be one of these exact strings.
// TypeScript will throw an error if you try to use any other value.
export type DomainType =
  | "custom" // Real domain like myproject.com — best signal
  | "developer" // Hosted on dev platforms like Vercel/Netlify — still good
  | "social" // Social media link (x.com, t.me, etc.) — not a real website
  | "aggregator" // Link aggregator (linktr.ee, bio.link) — lazy/suspicious
  | "free-builder" // Free website builder (Wix, Carrd) — low effort
  | "unknown"; // Couldn't parse the URL at all

// The result object returned by runTier1()
export interface Tier1Result {
  passed: boolean; // Did the domain pass our check? (true = looks legit)
  reason?: string; // Why it failed (only set when passed = false)
  // The ? makes this optional — we don't need a reason when it passes
  domainType: DomainType; // What category the domain falls into
}

// --- Domain blocklists ---
// These are arrays of domains/suffixes we check against.
// If a token's website matches any of these, it gets rejected.

// Social media domains — these are NOT real project websites.
// Projects that list "x.com/mytoken" as their website are just
// linking to their social media, which anyone can create in 30 seconds.
const SOCIAL_DOMAINS = [
  "x.com", // Twitter/X
  "twitter.com", // Old Twitter domain
  "t.me", // Telegram
  "telegram.me", // Telegram alternative domain
  "discord.gg", // Discord invite links
  "discord.com", // Discord
  "reddit.com", // Reddit
  "medium.com", // Blogging platform
  "youtube.com", // YouTube
  "youtu.be", // YouTube short links
  "instagram.com", // Instagram
  "facebook.com", // Facebook
  "fb.com", // Facebook short domain
  "tiktok.com", // TikTok
  "twitch.tv", // Twitch
  "linkedin.com", // LinkedIn
];

// Link aggregator domains — services like Linktree that let you
// create a page with a bunch of links. Super low effort, often
// used by meme coins to look like they have a "website."
const AGGREGATOR_DOMAINS = [
  "linktr.ee", // Linktree — the most common one
  "bio.link", // Bio link
  "beacons.ai", // Beacons
  "linkin.bio", // Link in bio
  "campsite.bio", // Campsite
  "lnk.to", // Lnk.to
  "allmylinks.com", // All My Links
  "hoo.be", // Hoo.be
  "tap.bio", // Tap Bio
];

// Free website builder suffixes — these are subdomains of free website
// builders. Having "mytoken.wixsite.com" is slightly better than a
// social link, but still very low effort and suspicious.
// We check if the hostname ENDS WITH these strings (suffix match).
const FREE_BUILDER_SUFFIXES = [
  ".wixsite.com", // Wix free tier
  ".wix.com", // Wix
  ".blogspot.com", // Blogger/Blogspot
  ".carrd.co", // Carrd — very popular for quick landing pages
  ".weebly.com", // Weebly
  ".wordpress.com", // WordPress.com free tier (not self-hosted WordPress)
  ".squarespace.com", // Squarespace
  ".webflow.io", // Webflow free tier
  ".godaddysites.com", // GoDaddy website builder
  ".jimdosite.com", // Jimdo
  ".my.canva.site", // Canva websites
  ".framer.website", // Framer
];

// Developer platform suffixes — these are hosting platforms used by
// real developers. Having "mytoken.vercel.app" means someone actually
// wrote code and deployed it, which is a good signal.
// These PASS the check (but are labeled "developer" not "custom").
const DEVELOPER_SUFFIXES = [
  ".vercel.app", // Vercel — popular for Next.js/React apps
  ".netlify.app", // Netlify — popular for static sites
  ".github.io", // GitHub Pages
  ".pages.dev", // Cloudflare Pages
  ".surge.sh", // Surge.sh
  ".render.com", // Render
  ".fly.dev", // Fly.io
  ".railway.app", // Railway
];

// --- Helpers ---

// extractHostname takes a raw URL string and returns just the hostname part.
// Example: "https://www.mytoken.com/about" → "mytoken.com"
// Returns null if the URL is completely unparseable.
function extractHostname(raw: string): string | null {
  try {
    // If the URL doesn't start with http, add https:// so the URL parser works.
    // Many tokens just list "mysite.com" without the protocol.
    const urlStr = raw.startsWith("http") ? raw : "https://" + raw;

    // new URL() is a built-in JavaScript class that parses URLs.
    // It throws an error if the URL is invalid (that's why we wrap in try/catch).
    const url = new URL(urlStr);

    // url.hostname gives us just the domain part (e.g. "www.mytoken.com")
    // We strip "www." because www.mytoken.com and mytoken.com are the same thing.
    // .toLowerCase() ensures case-insensitive matching.
    return url.hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    // If URL parsing fails, return null (we'll handle this in runTier1)
    return null;
  }
}

// --- Domain quality check ---

// runTier1 is the main exported function. Give it a website URL,
// and it tells you if the domain looks legit or not.
// This is called from index.ts for every token check.
export function runTier1(websiteUrl: string): Tier1Result {
  // Step 1: Extract the hostname from the URL
  const hostname = extractHostname(websiteUrl);

  // If we couldn't even parse the URL, fail immediately
  if (!hostname) {
    return { passed: false, reason: "Invalid URL", domainType: "unknown" };
  }

  // Step 2: Check against social media domains
  // We check both exact match (hostname === domain) and subdomain match
  // (hostname.endsWith("." + domain)) to catch things like "old.reddit.com"
  for (const domain of SOCIAL_DOMAINS) {
    if (hostname === domain || hostname.endsWith("." + domain)) {
      return {
        passed: false,
        reason: `Social link (${domain})`,
        domainType: "social",
      };
    }
  }

  // Step 3: Check against link aggregator domains (same logic as social)
  for (const domain of AGGREGATOR_DOMAINS) {
    if (hostname === domain || hostname.endsWith("." + domain)) {
      return {
        passed: false,
        reason: `Link aggregator (${domain})`,
        domainType: "aggregator",
      };
    }
  }

  // Step 4: Check against free website builder suffixes
  // We only check endsWith here because free builders always use subdomains
  // (e.g. mysite.wixsite.com, mysite.carrd.co)
  for (const suffix of FREE_BUILDER_SUFFIXES) {
    if (hostname.endsWith(suffix)) {
      return {
        passed: false,
        reason: `Free web builder (${suffix})`,
        domainType: "free-builder",
      };
    }
  }

  // Step 5: Check if it's on a developer platform
  // These PASS — having a Vercel/Netlify site means someone wrote real code
  for (const suffix of DEVELOPER_SUFFIXES) {
    if (hostname.endsWith(suffix)) {
      return { passed: true, domainType: "developer" };
    }
  }

  // Step 6: If it didn't match any blocklist or dev platform,
  // it must be a custom domain (e.g. mytoken.com) — best signal
  return { passed: true, domainType: "custom" };
}
