import { CONFIG } from '../config';
import { SprintCheckResult, SprintResult } from '../types/sprinter';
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
  /** Optional clickable title link - omit for alerts where there's no useful target. */
  url?: string;
  description: string;
  color: number;
  thumbnail?: { url: string };
  footer?: { text: string };
  timestamp: string;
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

/**
 * Returns an ISO 8601 timestamp for the Discord embed `timestamp` field.
 * Discord renders this in each viewer's local timezone.
 */
const isoTimestamp = (): string => new Date().toISOString();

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

// ── Sprinter summary lines ───────────────────────────────────────────

/**
 * Formats a single sprinter check as a bold "Label: ✅/❌" line.
 * Only `match` is a ✅ — `mismatch` and `not_found` both mean the expected
 * value isn't correctly present on the site.
 */
const formatSprintCheck = (check: SprintCheckResult | undefined, label: string): string | null => {
  if (!check) return null;
  return `**${label}: ${check.status === 'match' ? '✅' : '❌'}**`;
};

/**
 * Builds up to 2 bold description lines summarising the Qualty Sprinter scan.
 * Returns an empty array when no sprint data is available so the section is omitted.
 */
const buildSprintLines = (sprint: SprintResult | null | undefined): string[] => {
  if (!sprint || sprint.checks.length === 0) return [];

  const ca = sprint.checks.find((c) => c.type === 'ca');
  const twitter = sprint.checks.find((c) => c.type === 'social_twitter');

  return [formatSprintCheck(ca, 'Has CA'), formatSprintCheck(twitter, 'Correct X found')].filter(
    (line): line is string => line !== null,
  );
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
 * Claims with verdicts in the description, token metadata as inline fields,
 * and a 2-line Qualty Sprinter summary (Has CA / X match) appended to the
 * description when sprint data is available.
 */
export const buildVerificationEmbed = (
  token: Token,
  result: VerificationResult,
  sprint?: SprintResult | null,
): DiscordEmbed => {
  // Build the Sprinter block first so we can reserve room for it inside the
  // 4096-char description budget. If we truncated the whole description from
  // the tail, the Sprinter lines — which live at the bottom — would be the
  // first thing cut off on long alerts.
  const sprintLines = buildSprintLines(sprint);
  const sprintBlock = sprintLines.length > 0 ? `\n\n${sprintLines.join('\n')}` : '';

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

  // Truncate only the claims portion; the Sprinter block is appended verbatim
  // so Has CA / Correct X found always survives. `…` is U+2026, a single JS
  // character, so `length - 1 + '…'` lands exactly at the budget.
  let mainDescription = parts.join('\n').trimEnd();
  const maxMainLength = MAX_DESCRIPTION - sprintBlock.length;
  if (mainDescription.length > maxMainLength) {
    mainDescription = `${mainDescription.slice(0, maxMainLength - 1)}…`;
  }

  const description = `${mainDescription}${sprintBlock}`;

  return {
    title: `${token.symbol} | ${token.name}`,
    url: dashboardUrl(token.address),
    description,
    color: pickColor(result.verdicts, result.isDrainer),
    thumbnail: token.image ? { url: token.image } : undefined,
    timestamp: isoTimestamp(),
    fields: buildFields(token),
  };
};

/** Builds the full webhook payload with bot identity. */
export const buildWebhookPayload = (embed: DiscordEmbed): DiscordWebhookPayload => ({
  username: WEBHOOK_USERNAME,
  avatar_url: WEBHOOK_AVATAR_URL,
  embeds: [embed],
});

/**
 * Builds a minimal red-bordered embed for dev-facing service alerts.
 * No token fields, just the alert title, description, and timestamp.
 * `url` is omitted because Discord rejects empty-string URLs. Description
 * is truncated to `MAX_DESCRIPTION` because Discord rejects embeds whose
 * description exceeds 4096 chars; current callers stay well under the
 * limit but the guard protects future callers that interpolate (e.g.) an
 * error message into the description.
 */
export const buildServiceAlertEmbed = (title: string, description: string): DiscordEmbed => ({
  title,
  description: truncate(description, MAX_DESCRIPTION),
  color: COLOR_RED,
  timestamp: isoTimestamp(),
  fields: [],
});
