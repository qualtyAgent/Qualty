import { CONFIG } from '../config';
import { Token } from '../types/token';
import { ClaimStatus, ClaimVerdict, VerificationResult } from '../types/verification';

/** Discord embed field (inline or full-width). */
interface DiscordEmbedField {
  name: string;
  value: string;
  inline: boolean;
}

/** Discord embed object sent via webhook. */
export interface DiscordEmbed {
  title: string;
  url: string;
  description: string;
  color: number;
  thumbnail?: { url: string };
  footer: { text: string };
  fields: DiscordEmbedField[];
}

/** Discord webhook request body. */
export interface DiscordWebhookPayload {
  username: string;
  avatar_url: string;
  embeds: DiscordEmbed[];
}

// ── Constants ────────────────────────────────────────────────────────

const WEBHOOK_USERNAME = 'Qualty Alerts';
const WEBHOOK_AVATAR_URL = 'https://i.postimg.cc/QMhLCbNc/IMG-9568.jpg';

const STATUS_EMOJI: Record<ClaimStatus, string> = {
  verified: '✅',
  larp: '❌',
  broken: '⚠️',
  untestable: '❓',
  site_not_functioning: '💀',
  inconclusive: '🔍',
};

const COLOR_GREEN = 0x22c55e;
const COLOR_RED = 0xef4444;
const COLOR_YELLOW = 0xeab308;
const COLOR_GRAY = 0x6b7280;

const MAX_CLAIMS = 15;
const MAX_CLAIM_TEXT = 200;
const MAX_EVIDENCE_TEXT = 300;
const MAX_DESCRIPTION = 4096;

// ── Helpers ──────────────────────────────────────────────────────────

/** Truncates text to maxLen, appending "…" if it was longer. */
const truncate = (text: string, maxLen: number): string =>
  text.length <= maxLen ? text : `${text.slice(0, maxLen - 1)}…`;

/** Shortens a Solana address for display: first 6 + last 4 chars. */
const shortenAddress = (address: string): string =>
  address.length <= 12 ? address : `${address.slice(0, 6)}...${address.slice(-4)}`;

/** Picks embed color based on verdict distribution. */
const pickColor = (verdicts: ClaimVerdict[], isDrainer?: boolean): number => {
  if (isDrainer) return COLOR_RED;
  if (verdicts.length === 0) return COLOR_GRAY;

  const counts = countVerdicts(verdicts);
  if (counts.larp > 0) return COLOR_RED;
  if (counts.verified > verdicts.length / 2) return COLOR_GREEN;
  if (counts.verified > 0) return COLOR_YELLOW;
  return COLOR_GRAY;
};

/** Counts verdicts by status. */
const countVerdicts = (verdicts: ClaimVerdict[]): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const v of verdicts) {
    counts[v.status] = (counts[v.status] ?? 0) + 1;
  }
  return counts;
};

/** Builds a human-readable verdict summary line (e.g. "3/5 verified · 1 larp · 1 untestable"). */
const buildSummary = (verdicts: ClaimVerdict[]): string => {
  const total = verdicts.length;
  const counts = countVerdicts(verdicts);

  const parts: string[] = [];
  if (counts.verified) parts.push(`${counts.verified}/${total} verified`);
  if (counts.larp) parts.push(`${counts.larp} larp`);
  if (counts.broken) parts.push(`${counts.broken} broken`);
  if (counts.untestable) parts.push(`${counts.untestable} untestable`);
  if (counts.site_not_functioning) parts.push(`${counts.site_not_functioning} site down`);
  if (counts.inconclusive) parts.push(`${counts.inconclusive} inconclusive`);

  return parts.join(' · ') || 'No verdicts';
};

/** Returns the public Qualty dashboard URL for a token. */
const dashboardUrl = (address: string): string => {
  const origin = CONFIG.app.clientDomain ?? 'https://qualty.io';
  return `${origin}/dashboard/${address}?force=false`;
};

/** Returns the Solscan URL for a token. */
const solscanUrl = (address: string): string => `https://solscan.io/token/${address}`;

/** Formats "Today at h:mm AM/PM" for the embed footer. */
const formatFooterTimestamp = (): string => {
  const now = new Date();
  const time = now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
  return `Today at ${time}`;
};

// ── Claims section ───────────────────────────────────────────────────

const buildClaimBlock = (verdict: ClaimVerdict, index: number): string => {
  const num = String(index + 1).padStart(2, '0');
  const emoji = STATUS_EMOJI[verdict.status];

  const lines: string[] = [];
  lines.push(`**Claim ${num} ${emoji}**`);
  lines.push(truncate(verdict.claim, MAX_CLAIM_TEXT));

  if (verdict.evidence) {
    const evidenceLines = truncate(verdict.evidence, MAX_EVIDENCE_TEXT).split('\n');
    for (const line of evidenceLines) {
      lines.push(`> ${line}`);
    }
  }

  return lines.join('\n');
};

// ── Fields section ──────────────────────────────────────────────────

const buildFields = (token: Token): DiscordEmbedField[] => {
  const fields: DiscordEmbedField[] = [];

  // Contract Address
  fields.push({
    name: 'Contract Address',
    value: `[\`${shortenAddress(token.address)}\`](${solscanUrl(token.address)})`,
    inline: true,
  });

  // Project links
  const links: string[] = [];
  if (token.website) links.push(`[Web](${token.website})`);
  if (token.twitter) links.push(`[Twitter](${token.twitter})`);
  if (links.length > 0) {
    fields.push({
      name: 'Project links',
      value: links.join(' • '),
      inline: true,
    });
  }

  // More details
  fields.push({
    name: 'More details',
    value: `[View on Qualty.io](${dashboardUrl(token.address)})`,
    inline: true,
  });

  return fields;
};

// ── Main builder ─────────────────────────────────────────────────────

/**
 * Builds a Discord embed for a completed verification.
 * Claims with verdicts in the description, token metadata as inline fields, summary in the footer.
 */
export const buildVerificationEmbed = (token: Token, result: VerificationResult): DiscordEmbed => {
  const parts: string[] = [];

  // Drainer banner
  if (result.isDrainer) {
    parts.push('🚨 **DRAINER DETECTED** 🚨');
    parts.push('');
  }

  // Claims with verdicts
  const claimsToShow = result.verdicts.slice(0, MAX_CLAIMS);
  for (const [i, verdict] of claimsToShow.entries()) {
    parts.push(buildClaimBlock(verdict, i));
    parts.push('');
  }

  // Truncation notice
  if (result.verdicts.length > MAX_CLAIMS) {
    parts.push(`*…and ${result.verdicts.length - MAX_CLAIMS} more claims*`);
    parts.push('');
  }

  // Verdict summary at the bottom of claims
  parts.push(` \`${buildSummary(result.verdicts)}\``);

  // Build description, respecting Discord's 4096 char limit
  let description = parts.join('\n').trimEnd();
  if (description.length > MAX_DESCRIPTION) {
    description = `${description.slice(0, MAX_DESCRIPTION - 4)}…`;
  }

  return {
    title: `${token.symbol} | ${token.name}`,
    url: dashboardUrl(token.address),
    description,
    color: pickColor(result.verdicts, result.isDrainer),
    thumbnail: token.image ? { url: token.image } : undefined,
    footer: { text: formatFooterTimestamp() },
    fields: buildFields(token),
  };
};

/** Builds the full webhook payload with bot identity. */
export const buildWebhookPayload = (embed: DiscordEmbed): DiscordWebhookPayload => ({
  username: WEBHOOK_USERNAME,
  avatar_url: WEBHOOK_AVATAR_URL,
  embeds: [embed],
});
