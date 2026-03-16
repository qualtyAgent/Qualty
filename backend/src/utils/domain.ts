import { DomainCheckResult } from '../types/verification-pipeline';

// ====================================================================
// Domain blocklists — used to classify token-linked websites.
// A "real" project has its own custom domain; tokens that link to
// social profiles, aggregators, or free builders are suspicious.
// ====================================================================

/** Domains that are social media platforms (X, Telegram, Discord, etc.). */
const SOCIAL_DOMAINS = [
  'x.com',
  'twitter.com',
  't.co',
  't.me',
  'telegram.org',
  'telegram.me',
  'discord.gg',
  'discord.com',
  'reddit.com',
  'old.reddit.com',
  'medium.com',
  'youtube.com',
  'youtu.be',
  'music.youtube.com',
  'instagram.com',
  'facebook.com',
  'fb.com',
  'fb.me',
  'tiktok.com',
  'vm.tiktok.com',
  'twitch.tv',
  'linkedin.com',
  'pinterest.com',
  'pin.it',
  'snapchat.com',
  'tumblr.com',
  'threads.net',
  'bsky.app',
  'mastodon.social',
  'truthsocial.com',
  'signal.org',
  'whatsapp.com',
  'wechat.com',
  'weixin.qq.com',
  'line.me',
  'vk.com',
  'weibo.com',
  'quora.com',
];

/** Link-in-bio / link aggregator services (Linktree, beacons.ai, etc.). */
const AGGREGATOR_DOMAINS = [
  'linktr.ee',
  'bio.link',
  'beacons.ai',
  'linkin.bio',
  'campsite.bio',
  'lnk.to',
  'allmylinks.com',
  'hoo.be',
  'tap.bio',
  'lnk.bio',
  'contactinbio.com',
  'shor.by',
  'milkshake.app',
  'solo.to',
  'direct.me',
];

/** Link shortener domains (bit.ly, tinyurl.com, etc.). */
const LINK_SHORTENER_DOMAINS = [
  'bit.ly',
  'bitly.com',
  'goo.gl',
  'ow.ly',
  'tinyurl.com',
  'is.gd',
  'buff.ly',
  'adf.ly',
  'shorte.st',
  'cutt.ly',
  'rb.gy',
  'shorturl.at',
  'v.gd',
  'tiny.cc',
  'snip.ly',
  'rebrand.ly',
];

/** Crypto / DeFi / blockchain tools and exchanges. */
const CRYPTO_TOOL_DOMAINS = [
  'pump.fun',
  'dexscreener.com',
  'dextools.io',
  'birdeye.so',
  'defined.fi',
  'coingecko.com',
  'coinmarketcap.com',
  'coinbase.com',
  'binance.com',
  'kraken.com',
  'crypto.com',
  'solscan.io',
  'solana.fm',
  'explorer.solana.com',
  'etherscan.io',
  'bscscan.com',
  'polygonscan.com',
  'arbiscan.io',
  'snowtrace.io',
  'ftmscan.com',
  'raydium.io',
  'orca.so',
  'jup.ag',
  'jupiter.ag',
  'uniswap.org',
  'pancakeswap.finance',
  'sushiswap.com',
  'aave.com',
  'compound.finance',
  'opensea.io',
  'magiceden.io',
  'magiceden.us',
  'tensor.trade',
  'blur.io',
  'moonshot.money',
  'rugcheck.xyz',
  'bubblemaps.io',
  'photon-sol.tinyastro.io',
  'bullx.io',
  'gmgn.ai',
  'axiom.trade',
  'trojan.app',
];

/** News portals and media outlets. */
const NEWS_DOMAINS = [
  'cnn.com',
  'bbc.com',
  'bbc.co.uk',
  'foxnews.com',
  'nytimes.com',
  'washingtonpost.com',
  'reuters.com',
  'apnews.com',
  'aljazeera.com',
  'theguardian.com',
  'forbes.com',
  'bloomberg.com',
  'cnbc.com',
  'msnbc.com',
  'abcnews.go.com',
  'nbcnews.com',
  'cbsnews.com',
  'usatoday.com',
  'huffpost.com',
  'buzzfeed.com',
  'buzzfeednews.com',
  'vice.com',
  'vox.com',
  'thehill.com',
  'politico.com',
  'axios.com',
  'businessinsider.com',
  'insider.com',
  'techcrunch.com',
  'theverge.com',
  'wired.com',
  'arstechnica.com',
  'engadget.com',
  'mashable.com',
  'gizmodo.com',
  'kotaku.com',
  'cnet.com',
  'zdnet.com',
  'tomshardware.com',
  'nypost.com',
  'dailymail.co.uk',
  'news.yahoo.com',
  'news.google.com',
  'msn.com',
];

/** Meme, content, wiki, and reference sites. */
const CONTENT_DOMAINS = [
  'knowyourmeme.com',
  '9gag.com',
  'imgur.com',
  'giphy.com',
  'tenor.com',
  'ifunny.co',
  'memedroid.com',
  'cheezburger.com',
  'funnyjunk.com',
  'wikipedia.org',
  'en.wikipedia.org',
  'fandom.com',
  'wikia.com',
  'wikihow.com',
  'britannica.com',
  'dictionary.com',
];

/** Developer / code / hosting platforms (exact domain matches). */
const DEV_PLATFORM_DOMAINS = [
  'github.com',
  'gitlab.com',
  'bitbucket.org',
  'stackoverflow.com',
  'stackexchange.com',
  'codepen.io',
  'replit.com',
  'jsfiddle.net',
  'npmjs.com',
  'pypi.org',
  'crates.io',
  'docs.rs',
  'readthedocs.io',
  'gitbook.io',
];

/**
 * Miscellaneous blocked domains — search engines, e-commerce, streaming,
 * file sharing, and other platforms that are not project websites.
 */
const MISC_BLOCKED_DOMAINS = [
  // Search engines
  'google.com',
  'bing.com',
  'yahoo.com',
  'duckduckgo.com',
  'baidu.com',
  // E-commerce
  'amazon.com',
  'ebay.com',
  'etsy.com',
  'shopify.com',
  'gumroad.com',
  // File sharing / paste
  'drive.google.com',
  'docs.google.com',
  'sites.google.com',
  'dropbox.com',
  'wetransfer.com',
  'pastebin.com',
  'hastebin.com',
  'ghostbin.com',
  'mediafire.com',
  'mega.nz',
  // Streaming & video
  'kick.com',
  'rumble.com',
  'dailymotion.com',
  'vimeo.com',
  'bitchute.com',
  'odysee.com',
  'lbry.tv',
  'spotify.com',
  'open.spotify.com',
  'soundcloud.com',
  'bandcamp.com',
  'deezer.com',
  'music.apple.com',
  'netflix.com',
  'hulu.com',
  'disneyplus.com',
  'primevideo.com',
  'crunchyroll.com',
  // Website builders (exact domain — subdomain variants are in FREE_BUILDER_SUFFIXES)
  'wordpress.com',
  'blogger.com',
  'blogspot.com',
  'wix.com',
  'squarespace.com',
  'weebly.com',
  'carrd.co',
  'webflow.io',
  'notion.so',
  'notion.site',
  'substack.com',
  // Misc platforms
  'producthunt.com',
  'craigslist.org',
  'yelp.com',
  'tripadvisor.com',
  'imdb.com',
  'patreon.com',
  'ko-fi.com',
  'buymeacoffee.com',
  'fiverr.com',
  'upwork.com',
  'calendly.com',
  'typeform.com',
  'surveymonkey.com',
  'zoom.us',
  'meet.google.com',
  'slack.com',
];

/**
 * All blocked exact domains combined — checked before suffix matching.
 * These are domains where even the bare hostname should be rejected.
 */
const ALL_BLOCKED_DOMAINS = [
  ...LINK_SHORTENER_DOMAINS,
  ...CRYPTO_TOOL_DOMAINS,
  ...NEWS_DOMAINS,
  ...CONTENT_DOMAINS,
  ...DEV_PLATFORM_DOMAINS,
  ...MISC_BLOCKED_DOMAINS,
];

/** Suffixes of free website builders (Wix, Carrd, Squarespace, etc.). */
const FREE_BUILDER_SUFFIXES = [
  '.wixsite.com',
  '.wix.com',
  '.blogspot.com',
  '.blogspot.co.uk',
  '.carrd.co',
  '.weebly.com',
  '.wordpress.com',
  '.squarespace.com',
  '.webflow.io',
  '.godaddysites.com',
  '.jimdosite.com',
  '.my.canva.site',
  '.framer.website',
  '.framer.app',
  '.ghost.io',
  '.hashnode.dev',
  '.bubble.io',
  '.typedream.app',
  '.super.site',
  '.stan.store',
  '.notion.site',
  '.substack.com',
  '.beehiiv.com',
  '.ck.page',
  '.medium.com',
  '.tumblr.com',
  '.softr.app',
  '.glide.page',
  '.flutterflow.app',
  '.bigcartel.com',
  '.storenvy.com',
  '.etsy.com',
  '.gumroad.com',
  '.teachable.com',
  '.thinkific.com',
  '.kajabi.com',
  '.systeme.io',
  '.myshopify.com',
  '.fandom.com',
  '.wikia.com',
  '.miraheze.org',
  '.gitbook.io',
  '.readthedocs.io',
  '.readthedocs.org',
  '.bio.link',
  '.solo.to',
  '.beacons.ai',
  '.campsite.bio',
  '.tap.bio',
  '.lp.goo.gl',
  '.ipfs.io',
  '.ipfs.dweb.link',
  '.ipfs.nftstorage.link',
];

/** Suffixes of developer hosting platforms (Vercel, Netlify, GitHub Pages, etc.). */
const DEVELOPER_SUFFIXES = [
  '.vercel.app',
  '.netlify.app',
  '.github.io',
  '.gitlab.io',
  '.pages.dev',
  '.surge.sh',
  '.render.com',
  '.onrender.com',
  '.fly.dev',
  '.railway.app',
  '.herokuapp.com',
  '.web.app',
  '.firebaseapp.com',
  '.appspot.com',
  '.azurewebsites.net',
  '.cloudfront.net',
  '.workers.dev',
];

/** Strip protocol, `www.`, and path from a URL, returning just the lowercase hostname. */
const extractHostname = (raw: string): string | null => {
  try {
    const urlStr = raw.startsWith('http') ? raw : 'https://' + raw;
    const url = new URL(urlStr);
    return url.hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return null;
  }
};

/**
 * Classifies a website URL against known domain blocklists.
 * Returns whether the domain "passes" (custom/developer) or "fails" (social/aggregator/free-builder/blocked).
 * Used to detect tokens that link a social profile or link tree instead of a real project website.
 */
export const runDomainCheck = (websiteUrl: string): DomainCheckResult => {
  const hostname = extractHostname(websiteUrl);

  if (!hostname) {
    return { passed: false, reason: 'Invalid URL', domainType: 'unknown' };
  }

  // Check social domains (exact match + subdomain match)
  for (const domain of SOCIAL_DOMAINS) {
    if (hostname === domain || hostname.endsWith('.' + domain)) {
      return { passed: false, reason: `Social link (${domain})`, domainType: 'social' };
    }
  }

  // Check aggregator domains (exact match + subdomain match)
  for (const domain of AGGREGATOR_DOMAINS) {
    if (hostname === domain || hostname.endsWith('.' + domain)) {
      return { passed: false, reason: `Link aggregator (${domain})`, domainType: 'aggregator' };
    }
  }

  // Check free builder suffixes (subdomain match)
  for (const suffix of FREE_BUILDER_SUFFIXES) {
    if (hostname.endsWith(suffix)) {
      return { passed: false, reason: `Free web builder (${suffix})`, domainType: 'free-builder' };
    }
  }

  // Check all other blocked domains (link shorteners, crypto tools, news, content, dev platforms, misc)
  for (const domain of ALL_BLOCKED_DOMAINS) {
    if (hostname === domain || hostname.endsWith('.' + domain)) {
      return { passed: false, reason: `Blocked domain (${domain})`, domainType: 'blocked' };
    }
  }

  // Check developer suffixes (these pass — they're legit hosting but still developer platforms)
  for (const suffix of DEVELOPER_SUFFIXES) {
    if (hostname.endsWith(suffix)) {
      return { passed: true, domainType: 'developer' };
    }
  }

  return { passed: true, domainType: 'custom' };
};

/**
 * Checks whether a URL is a custom project website suitable for the monitor filter.
 *
 * A "real" project website is:
 * 1. Not in any blocklist (social, aggregator, crypto tools, news, etc.)
 * 2. Not a free builder subdomain
 * 3. Just a bare domain — no path beyond `/` (e.g. `example.com` not `example.com/page`)
 *
 * Developer hosting (Vercel, Netlify, etc.) is also accepted since projects
 * legitimately deploy to those platforms.
 *
 * @example
 * isCustomWebsite('https://myproject.com')          // true
 * isCustomWebsite('https://myapp.vercel.app')       // true
 * isCustomWebsite('https://twitter.com/user')       // false (social + has path)
 * isCustomWebsite('https://pump.fun')               // false (crypto tool)
 * isCustomWebsite('https://example.com/some/page')  // false (has path)
 * isCustomWebsite('')                               // false
 */
export const isCustomWebsite = (url: string | undefined | null): boolean => {
  if (!url || !url.trim()) return false;

  // Parse the URL to check for extra path segments
  try {
    const urlStr = url.startsWith('http') ? url : 'https://' + url;
    const parsed = new URL(urlStr);

    // Reject URLs with a path beyond the root — a real project site is
    // listed as just "domain.com", not "domain.com/some/page"
    if (parsed.pathname !== '/' && parsed.pathname !== '') return false;
  } catch {
    return false;
  }

  // Run the full domain classification
  const result = runDomainCheck(url);
  return result.passed;
};
