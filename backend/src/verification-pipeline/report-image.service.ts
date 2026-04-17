import * as fs from 'node:fs';
import * as path from 'node:path';

import { Injectable, Logger } from '@nestjs/common';
import { Resvg } from '@resvg/resvg-js';
import axios from 'axios';

import { TokenService } from '../token/token.service';
import { Token } from '../types/token';
import { ClaimStatus, VerificationResult } from '../types/verification';
import { extractIpfsPath, IPFS_GATEWAYS } from '../utils/ipfs';
import { toVerificationResult } from '../verification/verification.converters';
import { VerificationService } from '../verification/verification.service';

// ============================================================================
// Layout constants
// ============================================================================
// These pixel values match the report card background image (report_card.png)
// and define where each element is drawn on the final SVG canvas.

const EXPORT_WIDTH = 1451;
const EXPORT_HEIGHT = 829;

/** Max claim rows shown on the card — extras are noted with an overflow label. */
const MAX_ROWS = 3;

const TOKEN_SYMBOL_MAX_CHARS = 14;

/** How long to wait for a single token image fetch before giving up. */
const TOKEN_IMAGE_FETCH_TIMEOUT_MS = 4500;

// Claim row geometry
const STATUS_PILL_HEIGHT = 44;
/** Pushes status text down to optically center it — uppercase-only labels
 *  peak above `dominant-baseline=middle` because they have no descenders. */
const STATUS_TEXT_NUDGE_Y = 2;
const CLAIM_TEXT_NUDGE_Y = 4;
const CLAIM_FONT_BASE = 28;
const CLAIM_FONT_MIN = 14;
const CLAIM_FONT_WEIGHT = 200;
const CLAIM_TRACKING_BASE = 2.8;
const CLAIM_TRACKING_MIN = 0;
const CLAIM_RIGHT_GAP = 22;
const CLAIM_FONT_STEP = 0.5;
const CLAIM_TRACKING_STEP = 0.1;
/** Max wrapped lines per claim row. Rows have ~84px vertical budget. */
const CLAIM_MAX_LINES = 2;
/** Line-height multiplier for wrapped claim text. */
const CLAIM_LINE_HEIGHT_EM = 1.15;

// Token tile (square image or letter fallback) position
const TOKEN_TILE_X = 86;
const TOKEN_TILE_Y = 183;
const TOKEN_TILE_SIZE = 146;

// Token title ($SYMBOL) position
const TOKEN_TITLE_X = 292;
const TOKEN_TITLE_CENTER_Y = TOKEN_TILE_Y + TOKEN_TILE_SIZE / 2;
const TOKEN_TITLE_FONT_SIZE = 78;

// Claim section origin and spacing
const CLAIM_X = 64;
const FIRST_CLAIM_CENTER_Y = 454;
const CLAIM_ROW_GAP = 84;

/** Right edge X coordinate that status pills are aligned to. Stays clear of
 *  the Q logo that starts around x=920 on the report_card.png background. */
const STATUS_RIGHT_EDGE = 750;

// Overflow note (e.g. "SHOWING 3 OF 5")
const OVERFLOW_NOTE_X = 64;
const OVERFLOW_NOTE_Y = 700;

// "BETA" badge in the top-right corner
const BETA_BADGE_WIDTH = 98;
const BETA_BADGE_HEIGHT = 32;
const BETA_BADGE_X = EXPORT_WIDTH - BETA_BADGE_WIDTH - 32;
const BETA_BADGE_Y = 26;

// ============================================================================
// Status pill color definitions
// ============================================================================
// Each claim verdict gets a colored pill with border, fill, and text color.

interface StatusStyle {
  label: string;
  border: string;
  fill: string;
  text: string;
}

const STATUS_STYLE: Record<ClaimStatus, StatusStyle> = {
  verified: {
    label: 'Verified',
    border: 'rgba(16, 185, 129, 0.35)',
    fill: 'rgba(16, 185, 129, 0.1)',
    text: 'rgb(110, 231, 183)',
  },
  broken: {
    label: 'Broken',
    border: 'rgba(245, 158, 11, 0.35)',
    fill: 'rgba(245, 158, 11, 0.1)',
    text: 'rgb(252, 211, 77)',
  },
  larp: {
    label: 'LARP',
    border: 'rgba(239, 68, 68, 0.35)',
    fill: 'rgba(239, 68, 68, 0.1)',
    text: 'rgb(252, 165, 165)',
  },
  untestable: {
    label: 'Untestable',
    border: 'rgba(255, 255, 255, 0.2)',
    fill: 'rgba(255, 255, 255, 0.05)',
    text: 'rgba(255, 255, 255, 0.72)',
  },
  site_not_functioning: {
    label: 'Site Issue',
    border: 'rgba(255, 255, 255, 0.2)',
    fill: 'rgba(255, 255, 255, 0.05)',
    text: 'rgba(255, 255, 255, 0.72)',
  },
  inconclusive: {
    label: 'Inconclusive',
    border: 'rgba(192, 132, 252, 0.3)',
    fill: 'rgba(168, 85, 247, 0.08)',
    text: 'rgb(233, 213, 255)',
  },
};

// ============================================================================
// Internal types
// ============================================================================

interface ExportRow {
  claim: string;
  status: StatusStyle;
}

interface ClaimTypography {
  fontSize: number;
  letterSpacing: number;
}

/** Shared typography + pre-wrapped lines for every claim row. */
interface ClaimLayout {
  typography: ClaimTypography;
  /** One entry per row, each is the wrapped lines for that row (1 to CLAIM_MAX_LINES). */
  wrappedClaims: string[][];
}

/** Generated report image ready to be sent as an HTTP response. */
export interface ReportImageOutput {
  /** PNG image as a Node.js Buffer. */
  buffer: Buffer;
  /** Suggested download filename, e.g. `"qualty-report-test.png"`. */
  filename: string;
}

// ============================================================================
// Pure helper functions
// ============================================================================

/** Escape special XML characters so user-provided text is safe inside SVG elements. */
const escapeXml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

/** Collapse all whitespace sequences into single spaces and trim edges. */
const collapseWhitespace = (value: string): string => value.replace(/\s+/g, ' ').trim();

/** Truncate text to `max` characters with an ellipsis if it exceeds the limit. */
const truncateText = (value: string, max: number): string => {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
};

/**
 * Clean a token symbol into a filesystem-safe string for the download filename.
 *
 * @example sanitizeFilenameSymbol("$TEST/123") // "test-123"
 */
const sanitizeFilenameSymbol = (value: string): string => {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
};

/** Build download filename from a token symbol. */
const buildFileName = (symbol: string): string => {
  const safe = sanitizeFilenameSymbol(symbol);
  return safe ? `qualty-report-${safe}.png` : 'qualty-report-token.png';
};

/**
 * Extract display-safe representations of the token symbol.
 * Returns the raw symbol, a display string (prefixed with "$"), and a 2-letter
 * tile string used as fallback when the token image can't be loaded.
 */
const tokenSymbolForDisplay = (token: Token): { symbol: string; display: string; tile: string } => {
  const symbol = collapseWhitespace(token.symbol || 'TOKEN') || 'TOKEN';
  // Strip leading "$" signs and uppercase — e.g. "$test" → "TEST"
  const stripped = symbol.replace(/^\$+/, '').toUpperCase();
  const shortened = truncateText(stripped, TOKEN_SYMBOL_MAX_CHARS);
  const display = shortened.length > 0 ? `$${shortened}` : '$TOKEN';
  // Tile: first 2 alphanumeric chars (e.g. "TEST" → "TE")
  const tile =
    stripped
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(0, 2)
      .toUpperCase() || 'TK';
  return { symbol: stripped || 'TOKEN', display, tile };
};

/** Convert verification verdicts into display rows (max 3). */
const toRows = (verification: VerificationResult): ExportRow[] => {
  // verdicts is always an array (required field in VerificationResult)
  if (verification.verdicts.length === 0) {
    return [{ claim: 'NO CLAIMS AVAILABLE', status: STATUS_STYLE.inconclusive }];
  }
  return verification.verdicts.slice(0, MAX_ROWS).map((verdict) => ({
    // Collapse whitespace so multi-line source claims wrap cleanly, and uppercase
    // here (not in CSS) because resvg-js doesn't apply `text-transform: uppercase`.
    claim: collapseWhitespace(verdict.claim).toUpperCase(),
    // STATUS_STYLE is Record<ClaimStatus, StatusStyle> — every status is always mapped
    status: STATUS_STYLE[verdict.status],
  }));
};

/** Calculate the width a status pill needs based on its label text. */
const statusPillWidth = (label: string): number => Math.max(170, label.length * 14 + 44);

/**
 * Estimate the rendered width of monospace claim text.
 * JetBrains Mono has uniform glyph widths, so `charCount * fontSize * 0.62`
 * is a reliable approximation without needing a Canvas/font metrics engine.
 */
const measureClaimWidth = (claim: string, fontSize: number, letterSpacing: number): number => {
  return claim.length * fontSize * 0.62 + Math.max(0, claim.length - 1) * letterSpacing;
};

/**
 * Append an ellipsis to `line` and trim characters from the end until the
 * resulting string fits within `width`. Used when a wrapped claim had to
 * drop words beyond the line budget — the ellipsis signals the cut.
 */
const appendEllipsisWithinWidth = (line: string, fontSize: number, letterSpacing: number, width: number): string => {
  let trimmed = line;
  while (trimmed.length > 0 && measureClaimWidth(`${trimmed}…`, fontSize, letterSpacing) > width) {
    trimmed = trimmed.slice(0, -1).trimEnd();
  }
  return `${trimmed}…`;
};

/**
 * Greedily wrap a claim into up to `maxLines` lines, each fitting within `width`.
 *
 * Returns `fit: true` when every word placed cleanly; `fit: false` when the
 * algorithm had to drop overflowing words (the last retained line gets an
 * ellipsis so the reader knows it was cut).
 */
const wrapToLines = (
  claim: string,
  fontSize: number,
  letterSpacing: number,
  width: number,
  maxLines: number,
): { lines: string[]; fit: boolean } => {
  const words = claim.split(/\s+/).filter((w) => w.length > 0);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current === '' ? word : `${current} ${word}`;
    if (measureClaimWidth(candidate, fontSize, letterSpacing) <= width) {
      current = candidate;
    } else {
      if (current !== '') lines.push(current);
      current = word;
    }
  }
  if (current !== '') lines.push(current);

  const allFitWidth = lines.every((l) => measureClaimWidth(l, fontSize, letterSpacing) <= width);
  if (lines.length <= maxLines && allFitWidth) {
    return { lines, fit: true };
  }

  // Overflow — truncate to maxLines and ellipsize the last retained line, whether
  // it overflowed width itself or we dropped words after it.
  const kept = lines.slice(0, maxLines);
  const lastIdx = kept.length - 1;
  kept[lastIdx] = appendEllipsisWithinWidth(kept[lastIdx], fontSize, letterSpacing, width);
  return { lines: kept, fit: false };
};

/**
 * Find the largest shared font size + letter spacing at which every claim wraps
 * into at most `CLAIM_MAX_LINES` lines within its available width. Returns the
 * typography plus the wrapped lines for each claim (so callers don't re-wrap).
 *
 * If no (fontSize, letterSpacing) pair in the search range produces a clean fit,
 * returns the min-size layout with any overflow ellipsized — so the function
 * always yields a valid layout.
 */
const fitSharedClaimTypography = (claims: string[], widths: number[]): ClaimLayout => {
  for (let fontSize = CLAIM_FONT_BASE; fontSize >= CLAIM_FONT_MIN; fontSize -= CLAIM_FONT_STEP) {
    const defaultTracking = Math.max(CLAIM_TRACKING_MIN, Math.min(CLAIM_TRACKING_BASE, fontSize * 0.08));

    for (
      let letterSpacing = defaultTracking;
      letterSpacing >= CLAIM_TRACKING_MIN;
      letterSpacing -= CLAIM_TRACKING_STEP
    ) {
      const fs = Number(fontSize.toFixed(2));
      const ls = Number(letterSpacing.toFixed(2));
      const wrapped = claims.map((claim, idx) => wrapToLines(claim, fs, ls, widths[idx], CLAIM_MAX_LINES));
      if (wrapped.every((w) => w.fit)) {
        return {
          typography: { fontSize: fs, letterSpacing: ls },
          wrappedClaims: wrapped.map((w) => w.lines),
        };
      }
    }
  }

  // Fallback: min typography with any overflow truncated.
  const fs = CLAIM_FONT_MIN;
  const ls = CLAIM_TRACKING_MIN;
  const wrapped = claims.map((claim, idx) => wrapToLines(claim, fs, ls, widths[idx], CLAIM_MAX_LINES));
  return {
    typography: { fontSize: fs, letterSpacing: ls },
    wrappedClaims: wrapped.map((w) => w.lines),
  };
};

// ============================================================================
// SVG fragment builders — each returns a self-contained SVG snippet
// ============================================================================

/** CSS class definitions embedded in the SVG `<style>` block. */
const buildSvgStyleBlock = (): string => `
  <style>
    .claim {
      fill: rgba(255, 255, 255, 0.92);
      font-family: "JetBrains Mono", monospace;
      font-weight: ${CLAIM_FONT_WEIGHT};
    }
    .status {
      font-family: "JetBrains Mono", monospace;
      font-size: 19px;
      letter-spacing: 1.2px;
      font-weight: 500;
      text-transform: uppercase;
    }
    .token-title {
      fill: rgba(255, 255, 255, 0.95);
      font-family: "Sora", sans-serif;
      font-size: ${TOKEN_TITLE_FONT_SIZE}px;
      font-weight: 500;
      letter-spacing: 0.18px;
    }
    .tile-text {
      fill: rgba(255, 255, 255, 0.92);
      font-family: "JetBrains Mono", monospace;
      font-size: 96px;
      font-weight: 500;
      letter-spacing: 2px;
    }
    .overflow-note {
      fill: rgba(255, 255, 255, 0.6);
      font-family: "JetBrains Mono", monospace;
      font-size: 18px;
      letter-spacing: 1.1px;
      text-transform: uppercase;
    }
    .beta-badge {
      fill: rgba(233, 214, 248, 0.95);
      font-family: "JetBrains Mono", monospace;
      font-size: 14px;
      font-weight: 600;
      letter-spacing: 1.4px;
      text-transform: uppercase;
    }
  </style>
`;

/** "BETA" pill badge in the top-right corner of the report card. */
const buildBetaBadgeSvg = (): string => `
  <rect
    x="${BETA_BADGE_X}"
    y="${BETA_BADGE_Y}"
    width="${BETA_BADGE_WIDTH}"
    height="${BETA_BADGE_HEIGHT}"
    rx="10"
    fill="rgba(156, 72, 226, 0.16)"
    stroke="rgba(156, 72, 226, 0.62)"
    stroke-width="1.5"
  />
  <text
    x="${BETA_BADGE_X + BETA_BADGE_WIDTH / 2}"
    y="${BETA_BADGE_Y + BETA_BADGE_HEIGHT / 2}"
    text-anchor="middle"
    dominant-baseline="central"
    alignment-baseline="central"
    class="beta-badge"
  >
    BETA
  </text>
`;

/**
 * Token image (or letter tile fallback) with a drop shadow.
 * When the image couldn't be fetched, draws a dark square with the first
 * two letters of the symbol centered in it.
 */
const buildTokenVisualSvg = (tokenImageDataUrl: string | null, tile: string): string => {
  const tileTextY = TOKEN_TILE_Y + Math.round(TOKEN_TILE_SIZE / 2 + 32);

  const shadowFilter = `
    <filter id="tokenTileShadow" x="-24%" y="-24%" width="148%" height="148%">
      <feDropShadow dx="0" dy="2" stdDeviation="2.2" flood-color="#000000" flood-opacity="0.34" />
    </filter>
  `;

  if (tokenImageDataUrl) {
    return `
      <defs>
        <clipPath id="tokenClip">
          <rect x="${TOKEN_TILE_X}" y="${TOKEN_TILE_Y}" width="${TOKEN_TILE_SIZE}" height="${TOKEN_TILE_SIZE}" rx="0" />
        </clipPath>
        ${shadowFilter}
      </defs>
      <g filter="url(#tokenTileShadow)">
        <rect x="${TOKEN_TILE_X}" y="${TOKEN_TILE_Y}"
          width="${TOKEN_TILE_SIZE}" height="${TOKEN_TILE_SIZE}" fill="#191b20" />
        <image
          href="${tokenImageDataUrl}"
          x="${TOKEN_TILE_X}"
          y="${TOKEN_TILE_Y}"
          width="${TOKEN_TILE_SIZE}"
          height="${TOKEN_TILE_SIZE}"
          preserveAspectRatio="xMidYMid slice"
          clip-path="url(#tokenClip)"
        />
      </g>
    `;
  }

  return `
    <defs>${shadowFilter}</defs>
    <rect
      x="${TOKEN_TILE_X}"
      y="${TOKEN_TILE_Y}"
      width="${TOKEN_TILE_SIZE}"
      height="${TOKEN_TILE_SIZE}"
      fill="#191b20"
      filter="url(#tokenTileShadow)"
    />
    <text x="${TOKEN_TILE_X + TOKEN_TILE_SIZE / 2}" y="${tileTextY}" text-anchor="middle" class="tile-text">
      ${escapeXml(tile)}
    </text>
  `;
};

/** Single claim row: (wrapped) label text on the left + colored status pill on the right. */
const buildClaimRowSvg = (
  row: ExportRow,
  rowCenterY: number,
  typography: ClaimTypography,
  pillX: number,
  pillWidth: number,
  claimLines: string[],
): string => {
  const pillY = rowCenterY - STATUS_PILL_HEIGHT / 2;
  const pillCenterY = pillY + STATUS_PILL_HEIGHT / 2 + STATUS_TEXT_NUDGE_Y;
  const statusLabel = row.status.label.toUpperCase();

  // Center the multi-line block on rowCenterY: stack each line one line-height below
  // the previous, starting at an offset that places the block's midpoint at rowCenterY.
  const lineHeightPx = typography.fontSize * CLAIM_LINE_HEIGHT_EM;
  const blockOffset = ((claimLines.length - 1) * lineHeightPx) / 2;
  const firstLineY = rowCenterY + CLAIM_TEXT_NUDGE_Y - blockOffset;

  const tspans = claimLines
    .map((line, index) => {
      const lineY = firstLineY + index * lineHeightPx;
      return `<tspan x="${CLAIM_X}" y="${lineY}">${escapeXml(line)}</tspan>`;
    })
    .join('');

  return `
    <text
      dominant-baseline="middle"
      alignment-baseline="middle"
      class="claim"
      font-size="${typography.fontSize}"
      letter-spacing="${typography.letterSpacing}"
    >
      ${tspans}
    </text>
    <rect
      x="${pillX}"
      y="${pillY}"
      width="${pillWidth}"
      height="${STATUS_PILL_HEIGHT}"
      rx="12"
      fill="${row.status.fill}"
      stroke="${row.status.border}"
      stroke-width="2.5"
    />
    <text
      x="${pillX + pillWidth / 2}"
      y="${pillCenterY}"
      text-anchor="middle"
      dominant-baseline="middle"
      alignment-baseline="middle"
      class="status"
      fill="${row.status.text}"
    >
      ${statusLabel}
    </text>
  `;
};

/** Overflow note (e.g. "SHOWING 3 OF 5") shown when claims exceed MAX_ROWS. */
const buildOverflowNoteSvg = (note: string | null): string => {
  if (!note) return '';
  return `<text x="${OVERFLOW_NOTE_X}" y="${OVERFLOW_NOTE_Y}" class="overflow-note">${escapeXml(note)}</text>`;
};

// ============================================================================
// Image URL helpers
// ============================================================================

/** Upgrade an http:// URL to https:// if applicable. Returns null for non-http URLs. */
const toHttpsVariant = (url: string): string | null => {
  if (!url.startsWith('http://')) return null;
  return `https://${url.slice('http://'.length)}`;
};

/**
 * Build a list of candidate URLs to try when fetching a token image.
 * Includes the original URL, an HTTPS upgrade, and IPFS gateway variants.
 */
const buildImageCandidates = (url: string | undefined): string[] => {
  if (!url) return [];
  const trimmed = collapseWhitespace(url);
  if (!trimmed) return [];

  const candidates = new Set<string>();
  candidates.add(trimmed);

  const httpsVariant = toHttpsVariant(trimmed);
  if (httpsVariant) candidates.add(httpsVariant);

  const ipfsPath = extractIpfsPath(trimmed);
  if (ipfsPath) {
    for (const gateway of IPFS_GATEWAYS) {
      candidates.add(`${gateway}${ipfsPath}`);
    }
  }

  return [...candidates];
};

// ============================================================================
// ReportImageService
// ============================================================================

/**
 * Server-side PNG report card generator.
 *
 * Fetches token + verification data from the database, builds an SVG template
 * with the report card background, token image, symbol, and claim status pills,
 * then renders it to a PNG buffer using resvg-js (a Rust-based SVG renderer).
 *
 * This eliminates the CORS issues that the previous browser-based approach had
 * with cross-origin token images on canvas.
 */
@Injectable()
export class ReportImageService {
  private readonly logger = new Logger(ReportImageService.name);

  /** Absolute paths to the TTF font files used by resvg-js for text rendering. */
  private fontPaths: string[] | null = null;

  /** Background image (report_card.png) as a base64 data URL, loaded once on first use. */
  private backgroundDataUrl: string | null = null;

  constructor(
    private readonly tokenService: TokenService,
    private readonly verificationService: VerificationService,
  ) {}

  // ============================
  // Public API
  // ============================

  /**
   * Generate a PNG verification report card for the given token address.
   *
   * Returns the PNG buffer + suggested filename, or null if the token doesn't
   * exist or doesn't have a completed verification.
   */
  async generateReport(address: string): Promise<ReportImageOutput | null> {
    // 1. Fetch token metadata from cache (DB)
    const token = await this.tokenService.findCached(address);
    if (!token) return null;

    // 2. Fetch the latest verification result from cache (DB)
    const verificationEntity = await this.verificationService.findLatest(address);
    if (!verificationEntity) return null;

    const verificationResult = toVerificationResult(verificationEntity);
    if (!verificationResult) return null;

    // 3. Ensure static assets are loaded (font paths + background data URL)
    this.ensureAssetsLoaded();

    // 4. Fetch the token's image server-side (no CORS restrictions on the backend)
    const tokenImageDataUrl = await this.fetchTokenImageDataUrl(token.image);

    // 5. Prepare display data
    const tokenInfo = tokenSymbolForDisplay(token);
    const rows = toRows(verificationResult);
    const totalClaims = verificationResult.verdicts.length;
    const overflowNote = totalClaims > MAX_ROWS ? `SHOWING ${MAX_ROWS} OF ${totalClaims}` : null;

    // 6. Build SVG string from the template
    const svg = this.buildSvg({
      tokenDisplay: tokenInfo.display,
      tokenTile: tokenInfo.tile,
      rows,
      overflowNote,
      tokenImageDataUrl,
    });

    // 7. Render SVG → PNG using resvg-js
    const pngBuffer = this.renderSvgToPng(svg);

    return {
      buffer: pngBuffer,
      filename: buildFileName(tokenInfo.symbol),
    };
  }

  // ============================
  // Asset loading (lazy, cached on the service instance)
  // ============================

  /**
   * Load font file paths and background image on first call.
   * Subsequent calls are no-ops since the values are cached.
   */
  private ensureAssetsLoaded(): void {
    if (!this.fontPaths) {
      this.fontPaths = this.loadFontPaths();
    }
    if (!this.backgroundDataUrl) {
      this.backgroundDataUrl = this.loadBackgroundDataUrl();
    }
  }

  /**
   * Resolve absolute paths to all TTF font files in the assets directory.
   * resvg-js accepts file paths directly (no need to read them into buffers).
   */
  private loadFontPaths(): string[] {
    // In both dev (src/assets/) and prod (dist/assets/), __dirname points to
    // the directory of this compiled file (dist/services/ or src/services/),
    // so we go up one level to reach the assets/ directory.
    const fontsDir = path.join(__dirname, '..', 'assets', 'fonts');
    const fontFiles = [
      'JetBrainsMono-ExtraLight.ttf',
      'JetBrainsMono-Regular.ttf',
      'JetBrainsMono-Medium.ttf',
      'JetBrainsMono-SemiBold.ttf',
      'Sora-Light.ttf',
      'Sora-Regular.ttf',
      'Sora-Medium.ttf',
    ];

    const paths = fontFiles.map((file) => path.join(fontsDir, file));

    // Verify all font files exist at startup to fail fast with a clear error
    for (const fontPath of paths) {
      /* v8 ignore next 3 -- deployment safety check, fonts always exist at runtime */
      if (!fs.existsSync(fontPath)) throw new Error(`Missing font file: ${fontPath}`);
    }

    this.logger.log(`Loaded ${paths.length} font files from ${fontsDir}`);
    return paths;
  }

  /**
   * Read the report card background PNG from disk and encode it as a base64
   * data URL that can be embedded directly in the SVG `<image>` element.
   */
  private loadBackgroundDataUrl(): string {
    const imgPath = path.join(__dirname, '..', 'assets', 'images', 'report_card.png');
    /* v8 ignore next 3 -- deployment safety check, background always exists at runtime */
    if (!fs.existsSync(imgPath)) throw new Error(`Missing background image: ${imgPath}`);

    const buffer = fs.readFileSync(imgPath);
    this.logger.log(`Loaded background image (${(buffer.byteLength / 1024).toFixed(0)} KB) from ${imgPath}`);

    return `data:image/png;base64,${buffer.toString('base64')}`;
  }

  // ============================
  // Token image fetching (server-side, no CORS)
  // ============================

  /**
   * Try to fetch the token image and convert it to a base64 data URL.
   * Tries the original URL first, then HTTPS/IPFS variants.
   * Returns null if all attempts fail (the SVG will use a letter tile fallback).
   */
  private async fetchTokenImageDataUrl(url: string | undefined): Promise<string | null> {
    const candidates = buildImageCandidates(url);
    if (candidates.length === 0) return null;

    for (const candidate of candidates) {
      const result = await this.fetchSingleImageAsDataUrl(candidate);
      if (result) return result;
    }

    return null;
  }

  /**
   * Fetch a single image URL and convert the response to a base64 data URL.
   * Returns null on any failure (network error, non-image content type, timeout, etc.).
   */
  private async fetchSingleImageAsDataUrl(url: string): Promise<string | null> {
    // Data URLs are already in the right format — pass through
    if (url.startsWith('data:image/')) return url;

    try {
      const res = await axios.get(url, {
        timeout: TOKEN_IMAGE_FETCH_TIMEOUT_MS,
        responseType: 'arraybuffer',
        validateStatus: () => true,
      });
      if (res.status < 200 || res.status >= 300) return null;

      const contentType = (res.headers['content-type'] as string) ?? '';
      if (!contentType.startsWith('image/')) return null;

      const buffer = Buffer.from(res.data);
      if (buffer.byteLength === 0) return null;

      // Extract the MIME type before any parameters (e.g. "image/png; charset=utf-8" → "image/png").
      // split(';') always returns at least one element, and we already verified contentType
      // starts with 'image/' above, so the first segment is always a valid MIME type.
      const mimeType = contentType.split(';')[0].trim();
      return `data:${mimeType};base64,${buffer.toString('base64')}`;
    } catch {
      return null;
    }
  }

  // ============================
  // SVG template builder
  // ============================

  /**
   * Build the full SVG string by compositing the background image with
   * token info, claim rows, status pills, and badges.
   */
  private buildSvg(params: {
    tokenDisplay: string;
    tokenTile: string;
    rows: ExportRow[];
    overflowNote: string | null;
    tokenImageDataUrl: string | null;
  }): string {
    const { tokenDisplay, tokenTile, rows, overflowNote, tokenImageDataUrl } = params;

    // Status pill: compute shared width so all pills are the same size
    const sharedPillWidth = Math.max(...rows.map((row) => statusPillWidth(row.status.label.toUpperCase())));
    const sharedPillX = STATUS_RIGHT_EDGE - sharedPillWidth;
    const sharedClaimAvailableWidth = sharedPillX - CLAIM_RIGHT_GAP - CLAIM_X;

    // Find the best shared font size + per-row wrapped lines that fit all claim labels
    const layout = fitSharedClaimTypography(
      rows.map((row) => row.claim),
      rows.map(() => sharedClaimAvailableWidth),
    );

    // Build SVG markup for each claim row (wrapped text + status pill)
    const claimRowsMarkup = rows
      .map((row, index) => {
        const rowCenterY = FIRST_CLAIM_CENTER_Y + index * CLAIM_ROW_GAP;
        return buildClaimRowSvg(
          row,
          rowCenterY,
          layout.typography,
          sharedPillX,
          sharedPillWidth,
          layout.wrappedClaims[index],
        );
      })
      .join('');

    return `
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="${EXPORT_WIDTH}"
      height="${EXPORT_HEIGHT}"
      viewBox="0 0 ${EXPORT_WIDTH} ${EXPORT_HEIGHT}"
    >
      ${buildSvgStyleBlock()}
      <image href="${this.backgroundDataUrl}" x="0" y="0" width="${EXPORT_WIDTH}" height="${EXPORT_HEIGHT}" />
      ${buildBetaBadgeSvg()}
      ${buildTokenVisualSvg(tokenImageDataUrl, tokenTile)}
      <text
        x="${TOKEN_TITLE_X}"
        y="${TOKEN_TITLE_CENTER_Y}"
        dominant-baseline="central"
        alignment-baseline="central"
        class="token-title"
      >
        ${escapeXml(tokenDisplay)}
      </text>
      ${claimRowsMarkup}
      ${buildOverflowNoteSvg(overflowNote)}
    </svg>
  `;
  }

  // ============================
  // SVG → PNG rendering
  // ============================

  /**
   * Render an SVG string to a PNG buffer using resvg-js.
   * Uses the pre-loaded font file paths so text renders correctly
   * without depending on system-installed fonts.
   */
  private renderSvgToPng(svg: string): Buffer {
    const resvg = new Resvg(svg, {
      fitTo: { mode: 'width' as const, value: EXPORT_WIDTH },
      font: {
        fontFiles: this.fontPaths!,
        loadSystemFonts: false,
        defaultFontFamily: 'JetBrains Mono',
      },
    });

    const rendered = resvg.render();
    return Buffer.from(rendered.asPng());
  }
}
