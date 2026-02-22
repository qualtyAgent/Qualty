import { DomainCheckResult } from '../types/verification-pipeline';

// ============================
// Domain blocklists
// ============================

const SOCIAL_DOMAINS = [
  'x.com',
  'twitter.com',
  't.me',
  'telegram.me',
  'discord.gg',
  'discord.com',
  'reddit.com',
  'medium.com',
  'youtube.com',
  'youtu.be',
  'instagram.com',
  'facebook.com',
  'fb.com',
  'tiktok.com',
  'twitch.tv',
  'linkedin.com',
];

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
];

const FREE_BUILDER_SUFFIXES = [
  '.wixsite.com',
  '.wix.com',
  '.blogspot.com',
  '.carrd.co',
  '.weebly.com',
  '.wordpress.com',
  '.squarespace.com',
  '.webflow.io',
  '.godaddysites.com',
  '.jimdosite.com',
  '.my.canva.site',
  '.framer.website',
];

const DEVELOPER_SUFFIXES = [
  '.vercel.app',
  '.netlify.app',
  '.github.io',
  '.pages.dev',
  '.surge.sh',
  '.render.com',
  '.fly.dev',
  '.railway.app',
];

// ============================
// Helpers
// ============================

const extractHostname = (raw: string): string | null => {
  try {
    const urlStr = raw.startsWith('http') ? raw : 'https://' + raw;
    const url = new URL(urlStr);
    return url.hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return null;
  }
};

// ============================
// Domain check
// ============================

/**
 * Classifies a website URL against known domain blocklists.
 * Returns whether the domain "passes" (custom/developer) or "fails" (social/aggregator/free-builder).
 * Used to detect tokens that link a social profile or link tree instead of a real project website.
 */
export const runDomainCheck = (websiteUrl: string): DomainCheckResult => {
  const hostname = extractHostname(websiteUrl);

  if (!hostname) {
    return { passed: false, reason: 'Invalid URL', domainType: 'unknown' };
  }

  for (const domain of SOCIAL_DOMAINS) {
    if (hostname === domain || hostname.endsWith('.' + domain)) {
      return { passed: false, reason: `Social link (${domain})`, domainType: 'social' };
    }
  }

  for (const domain of AGGREGATOR_DOMAINS) {
    if (hostname === domain || hostname.endsWith('.' + domain)) {
      return { passed: false, reason: `Link aggregator (${domain})`, domainType: 'aggregator' };
    }
  }

  for (const suffix of FREE_BUILDER_SUFFIXES) {
    if (hostname.endsWith(suffix)) {
      return { passed: false, reason: `Free web builder (${suffix})`, domainType: 'free-builder' };
    }
  }

  for (const suffix of DEVELOPER_SUFFIXES) {
    if (hostname.endsWith(suffix)) {
      return { passed: true, domainType: 'developer' };
    }
  }

  return { passed: true, domainType: 'custom' };
};
