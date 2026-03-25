import { Token } from '../types/token';
import { ClaimStatus, ClaimVerdict, VerificationResult } from '../types/verification';

/** Discord embed object sent via webhook. */
export interface DiscordEmbed {
  title: string;
  description: string;
  color: number;
  thumbnail?: { url: string };
  timestamp: string;
}

/** Discord webhook request body. */
export interface DiscordWebhookPayload {
  embeds: DiscordEmbed[];
}

// ── Constants ────────────────────────────────────────────────────────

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
  address.length <= 12 ? address : `${address.slice(0, 6)}…${address.slice(-4)}`;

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

// ── Metadata section ─────────────────────────────────────────────────

const buildMetadataBlock = (token: Token): string => {
  const lines: string[] = [];

  // CA linked to Solscan
  lines.push(`[${shortenAddress(token.address)}](https://solscan.io/token/${token.address})`);

  // Website + Twitter on one line
  const links: string[] = [];
  if (token.website) {
    const displayUrl = token.website.replace(/^https?:\/\//, '').replace(/\/$/, '');
    links.push(`🌐 [${displayUrl}](${token.website})`);
  }
  if (token.twitter) {
    const handle = token.twitter.replace(/^https?:\/\/(x\.com|twitter\.com)\//, '@');
    links.push(`𝕏 [${handle}](${token.twitter})`);
  }
  if (links.length > 0) lines.push(links.join(' · '));

  return lines.join('\n');
};

// ── Claims section ───────────────────────────────────────────────────

const buildClaimBlock = (verdict: ClaimVerdict, index: number): string => {
  const num = String(index + 1).padStart(2, '0');
  const emoji = STATUS_EMOJI[verdict.status];

  const lines: string[] = [];
  lines.push(`**Claim ${num}** ${emoji}`);
  lines.push(truncate(verdict.claim, MAX_CLAIM_TEXT));

  if (verdict.evidence) {
    // Each line of evidence gets a blockquote prefix
    const evidenceLines = truncate(verdict.evidence, MAX_EVIDENCE_TEXT).split('\n');
    for (const line of evidenceLines) {
      lines.push(`> ${line}`);
    }
  }

  return lines.join('\n');
};

// ── Main builder ─────────────────────────────────────────────────────

/**
 * Builds a Discord embed for a completed verification.
 * Mirrors the dashboard layout: token metadata → numbered claims with verdicts → summary.
 */
export const buildVerificationEmbed = (token: Token, result: VerificationResult): DiscordEmbed => {
  const parts: string[] = [];

  // Drainer banner
  if (result.isDrainer) {
    parts.push('🚨 **DRAINER DETECTED** 🚨');
    parts.push('');
  }

  // Token metadata
  parts.push(buildMetadataBlock(token));
  parts.push('');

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

  // Summary
  parts.push(`**${buildSummary(result.verdicts)}**`);

  // Build description, respecting Discord's 4096 char limit
  let description = parts.join('\n');
  if (description.length > MAX_DESCRIPTION) {
    description = `${description.slice(0, MAX_DESCRIPTION - 4)}…`;
  }

  return {
    title: `${token.symbol} | ${token.name}`,
    description,
    color: pickColor(result.verdicts, result.isDrainer),
    thumbnail: token.image ? { url: token.image } : undefined,
    timestamp: new Date().toISOString(),
  };
};
