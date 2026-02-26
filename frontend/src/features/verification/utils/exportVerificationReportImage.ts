import type { Token } from "../../../api/types/token";
import type { ClaimStatus, VerificationResult } from "../../../api/types/verification";
import { API_BASE_URL } from "../../../constants/api";

const REPORT_CARD_BACKGROUND_PATH = "/images/report_card.png";
const EXPORT_WIDTH = 1451;
const EXPORT_HEIGHT = 829;
const MAX_ROWS = 3;
const TOKEN_SYMBOL_MAX_CHARS = 14;
const TOKEN_IMAGE_FETCH_TIMEOUT_MS = 4500;
const STATUS_PILL_HEIGHT = 44;
const STATUS_TEXT_NUDGE_Y = 0;
const CLAIM_TEXT_NUDGE_Y = 4;
const CLAIM_FONT_BASE = 62;
const CLAIM_FONT_MIN = 9;
const CLAIM_FONT_WEIGHT = 200;
const CLAIM_TRACKING_BASE = 2.8;
const CLAIM_TRACKING_MIN = 0;
const CLAIM_RIGHT_GAP = 22;
const CLAIM_FONT_STEP = 0.5;
const CLAIM_TRACKING_STEP = 0.1;
const TOKEN_TILE_X = 86;
const TOKEN_TILE_Y = 183;
const TOKEN_TILE_SIZE = 146;
const TOKEN_TITLE_X = 292;
const TOKEN_TITLE_CENTER_Y = TOKEN_TILE_Y + TOKEN_TILE_SIZE / 2;
const TOKEN_TITLE_FONT_SIZE = 78;
const CLAIM_X = 64;
const FIRST_CLAIM_CENTER_Y = 454;
const CLAIM_ROW_GAP = 84;
const STATUS_RIGHT_EDGE = 495;
const OVERFLOW_NOTE_X = 64;
const OVERFLOW_NOTE_Y = 700;
const BETA_BADGE_WIDTH = 98;
const BETA_BADGE_HEIGHT = 32;
const BETA_BADGE_X = EXPORT_WIDTH - BETA_BADGE_WIDTH - 32;
const BETA_BADGE_Y = 26;

const IPFS_GATEWAYS = [
  "https://pump.mypinata.cloud/ipfs/",
  "https://ipfs.io/ipfs/",
  "https://cloudflare-ipfs.com/ipfs/",
];

interface StatusStyle {
  label: string;
  border: string;
  fill: string;
  text: string;
}

const STATUS_STYLE: Record<ClaimStatus, StatusStyle> = {
  verified: {
    label: "Verified",
    border: "rgba(16, 185, 129, 0.35)",
    fill: "rgba(16, 185, 129, 0.1)",
    text: "rgb(110, 231, 183)",
  },
  larp: {
    label: "LARP",
    border: "rgba(239, 68, 68, 0.35)",
    fill: "rgba(239, 68, 68, 0.1)",
    text: "rgb(252, 165, 165)",
  },
  untestable: {
    label: "Untestable",
    border: "rgba(255, 255, 255, 0.2)",
    fill: "rgba(255, 255, 255, 0.05)",
    text: "rgba(255, 255, 255, 0.72)",
  },
  site_not_functioning: {
    label: "Site Issue",
    border: "rgba(255, 255, 255, 0.2)",
    fill: "rgba(255, 255, 255, 0.05)",
    text: "rgba(255, 255, 255, 0.72)",
  },
  inconclusive: {
    label: "Inconclusive",
    border: "rgba(192, 132, 252, 0.3)",
    fill: "rgba(168, 85, 247, 0.08)",
    text: "rgb(233, 213, 255)",
  },
};

interface ExportRow {
  claim: string;
  status: StatusStyle;
}

interface ClaimTypography {
  fontSize: number;
  letterSpacing: number;
}

export interface ExportVerificationReportImageInput {
  token: Token;
  verification: VerificationResult;
  filenameSymbol?: string;
}

export interface GeneratedVerificationReportImage {
  blob: Blob;
  filename: string;
}

let reportCardBackgroundDataUrlPromise: Promise<string> | null = null;
let claimMeasureContext: CanvasRenderingContext2D | null = null;

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function truncateText(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function sanitizeFilenameSymbol(value: string | undefined): string {
  if (!value) return "";
  return value
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function buildFileName(symbol: string | undefined): string {
  const safe = sanitizeFilenameSymbol(symbol);
  return safe ? `qualty-report-${safe}.png` : "qualty-report-token.png";
}

function tokenSymbolForDisplay(token: Token): { symbol: string; display: string; tile: string } {
  const symbol = collapseWhitespace(token.symbol || "TOKEN") || "TOKEN";
  const stripped = symbol.replace(/^\$+/, "").toUpperCase();
  const shortened = truncateText(stripped, TOKEN_SYMBOL_MAX_CHARS);
  const display = shortened.length > 0 ? `$${shortened}` : "$TOKEN";
  const tile = stripped.replace(/[^A-Za-z0-9]/g, "").slice(0, 2).toUpperCase() || "TK";
  return { symbol: stripped || "TOKEN", display, tile };
}

function toRows(verification: VerificationResult): ExportRow[] {
  const verdicts = verification.verdicts ?? [];
  if (verdicts.length === 0) {
    return [
      {
        claim: "NO CLAIMS AVAILABLE",
        status: STATUS_STYLE.inconclusive,
      },
    ];
  }

  return verdicts.slice(0, MAX_ROWS).map((verdict, index) => ({
    claim: `UTILITY ${index + 1}`,
    status: STATUS_STYLE[verdict.status] ?? STATUS_STYLE.inconclusive,
  }));
}

function statusPillWidth(label: string): number {
  return Math.max(170, label.length * 14 + 44);
}

function getClaimMeasureContext(): CanvasRenderingContext2D | null {
  if (claimMeasureContext) return claimMeasureContext;

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  claimMeasureContext = ctx;
  return claimMeasureContext;
}

function measureClaimWidth(claim: string, fontSize: number, letterSpacing: number): number {
  const text = claim || " ";
  const ctx = getClaimMeasureContext();

  if (ctx) {
    ctx.font = `${CLAIM_FONT_WEIGHT} ${fontSize}px "JetBrains Mono", "SFMono-Regular", Menlo, Consolas, monospace`;
    return ctx.measureText(text).width + Math.max(0, text.length - 1) * letterSpacing;
  }

  // Fallback estimate if canvas context is unavailable.
  return text.length * fontSize * 0.62 + Math.max(0, text.length - 1) * letterSpacing;
}

function claimsFitTypography(claims: string[], widths: number[], typography: ClaimTypography): boolean {
  return claims.every(
    (claim, idx) => measureClaimWidth(claim, typography.fontSize, typography.letterSpacing) <= widths[idx],
  );
}

function fitSharedClaimTypography(claims: string[], widths: number[]): ClaimTypography {
  for (let fontSize = CLAIM_FONT_BASE; fontSize >= CLAIM_FONT_MIN; fontSize -= CLAIM_FONT_STEP) {
    const defaultTracking = Math.max(CLAIM_TRACKING_MIN, Math.min(CLAIM_TRACKING_BASE, fontSize * 0.08));

    for (
      let letterSpacing = defaultTracking;
      letterSpacing >= CLAIM_TRACKING_MIN;
      letterSpacing -= CLAIM_TRACKING_STEP
    ) {
      const typography: ClaimTypography = {
        fontSize: Number(fontSize.toFixed(2)),
        letterSpacing: Number(letterSpacing.toFixed(2)),
      };
      if (claimsFitTypography(claims, widths, typography)) {
        return typography;
      }
    }
  }

  return {
    fontSize: CLAIM_FONT_MIN,
    letterSpacing: CLAIM_TRACKING_MIN,
  };
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Failed to convert image blob to data URL"));
      }
    };
    reader.onerror = () => reject(new Error("Failed to read image blob"));
    reader.readAsDataURL(blob);
  });
}

function extractIpfsPath(url: string): string | null {
  const protocolMatch = url.match(/^ipfs:\/\/(.+)$/i);
  if (protocolMatch?.[1]) {
    return protocolMatch[1].replace(/^ipfs\//i, "");
  }

  try {
    const parsed = new URL(url);
    const pathMatch = parsed.pathname.match(/\/ipfs\/(.+)$/i);
    if (!pathMatch?.[1]) return null;

    return `${pathMatch[1]}${parsed.search ?? ""}`;
  } catch {
    return null;
  }
}

function toHttpsVariant(url: string): string | null {
  if (!url.startsWith("http://")) return null;
  return `https://${url.slice("http://".length)}`;
}

function buildImageCandidates(url: string | undefined): string[] {
  if (!url) return [];
  const trimmed = collapseWhitespace(url);
  if (!trimmed) return [];

  const candidates = new Set<string>();
  candidates.add(trimmed);

  const httpsVariant = toHttpsVariant(trimmed);
  if (httpsVariant) {
    candidates.add(httpsVariant);
  }

  const ipfsPath = extractIpfsPath(trimmed);
  if (ipfsPath) {
    for (const gateway of IPFS_GATEWAYS) {
      candidates.add(`${gateway}${ipfsPath}`);
    }
  }

  return [...candidates];
}

function buildProxyUrl(imageUrl: string): string {
  const base = API_BASE_URL.replace(/\/+$/, "");
  return `${base}/verifications/image-proxy?url=${encodeURIComponent(imageUrl)}`;
}

async function fetchImageDataUrl(url: string): Promise<string | null> {
  if (url.startsWith("data:image/")) return url;

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), TOKEN_IMAGE_FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(url, { mode: "cors", credentials: "omit", signal: controller.signal });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith("image/")) return null;
    return await blobToDataUrl(blob);
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

async function fetchTokenImageDataUrl(url: string | undefined): Promise<string | null> {
  const candidates = buildImageCandidates(url);
  if (candidates.length === 0) return null;

  for (const candidate of candidates) {
    const result = await fetchImageDataUrl(candidate);
    if (result) return result;
  }

  for (const candidate of candidates) {
    const result = await fetchImageDataUrl(buildProxyUrl(candidate));
    if (result) return result;
  }

  return null;
}

async function getReportCardBackgroundDataUrl(): Promise<string> {
  if (!reportCardBackgroundDataUrlPromise) {
    reportCardBackgroundDataUrlPromise = (async () => {
      const result = await fetchImageDataUrl(REPORT_CARD_BACKGROUND_PATH);
      if (!result) {
        throw new Error("Failed to load report card background image");
      }
      return result;
    })().catch((error: unknown) => {
      // Allow retries on subsequent export attempts after transient failures.
      reportCardBackgroundDataUrlPromise = null;
      throw error;
    });
  }

  return reportCardBackgroundDataUrlPromise;
}

function buildSvg(params: {
  backgroundDataUrl: string;
  tokenDisplay: string;
  tokenTile: string;
  rows: ExportRow[];
  overflowNote: string | null;
  tokenImageDataUrl: string | null;
}): string {
  const { backgroundDataUrl, tokenDisplay, tokenTile, rows, overflowNote, tokenImageDataUrl } = params;

  const tileX = TOKEN_TILE_X;
  const tileY = TOKEN_TILE_Y;
  const tileSize = TOKEN_TILE_SIZE;
  const tileTextY = tileY + Math.round(tileSize / 2 + 32);
  const tokenCenterY = TOKEN_TITLE_CENTER_Y;
  const statusRightEdge = STATUS_RIGHT_EDGE;
  const claimX = CLAIM_X;
  const sharedPillWidth = Math.max(...rows.map((row) => statusPillWidth(row.status.label.toUpperCase())));
  const sharedPillX = statusRightEdge - sharedPillWidth;
  const sharedClaimAvailableWidth = sharedPillX - CLAIM_RIGHT_GAP - claimX;

  const rowLayout = rows.map((row, index) => {
    const rowCenterY = FIRST_CLAIM_CENTER_Y + index * CLAIM_ROW_GAP;
    const renderStatusLabel = row.status.label.toUpperCase();

    return {
      row,
      rowCenterY,
      renderStatusLabel,
    };
  });

  const sharedClaimTypography = fitSharedClaimTypography(
    rowLayout.map((item) => item.row.claim),
    rowLayout.map(() => sharedClaimAvailableWidth),
  );

  const rowsMarkup = rowLayout
    .map(({ row, rowCenterY, renderStatusLabel }) => {
      const pillY = rowCenterY - STATUS_PILL_HEIGHT / 2;
      const pillCenterY = pillY + STATUS_PILL_HEIGHT / 2 + STATUS_TEXT_NUDGE_Y;
      const claimTextY = rowCenterY + CLAIM_TEXT_NUDGE_Y;

      return `
        <text
          x="${claimX}"
          y="${claimTextY}"
          dominant-baseline="middle"
          alignment-baseline="middle"
          class="claim"
          font-size="${sharedClaimTypography.fontSize}"
          letter-spacing="${sharedClaimTypography.letterSpacing}"
        >
          ${escapeXml(row.claim)}
        </text>
        <rect
          x="${sharedPillX}"
          y="${pillY}"
          width="${sharedPillWidth}"
          height="${STATUS_PILL_HEIGHT}"
          rx="12"
          fill="${row.status.fill}"
          stroke="${row.status.border}"
          stroke-width="2.5"
        />
        <text
          x="${sharedPillX + sharedPillWidth / 2}"
          y="${pillCenterY}"
          text-anchor="middle"
          dominant-baseline="middle"
          alignment-baseline="middle"
          class="status"
          fill="${row.status.text}"
        >
          ${renderStatusLabel}
        </text>
      `;
    })
    .join("");

  const tokenVisual = tokenImageDataUrl
    ? `
      <defs>
        <clipPath id="tokenClip">
          <rect x="${tileX}" y="${tileY}" width="${tileSize}" height="${tileSize}" rx="0" />
        </clipPath>
        <filter id="tokenTileShadow" x="-24%" y="-24%" width="148%" height="148%">
          <feDropShadow dx="0" dy="2" stdDeviation="2.2" flood-color="#000000" flood-opacity="0.34" />
        </filter>
      </defs>
      <g filter="url(#tokenTileShadow)">
        <rect x="${tileX}" y="${tileY}" width="${tileSize}" height="${tileSize}" fill="#191b20" />
        <image
          href="${tokenImageDataUrl}"
          x="${tileX}"
          y="${tileY}"
          width="${tileSize}"
          height="${tileSize}"
          preserveAspectRatio="xMidYMid slice"
          clip-path="url(#tokenClip)"
        />
      </g>
    `
    : `
      <defs>
        <filter id="tokenTileShadow" x="-24%" y="-24%" width="148%" height="148%">
          <feDropShadow dx="0" dy="2" stdDeviation="2.2" flood-color="#000000" flood-opacity="0.34" />
        </filter>
      </defs>
      <rect
        x="${tileX}"
        y="${tileY}"
        width="${tileSize}"
        height="${tileSize}"
        fill="#191b20"
        filter="url(#tokenTileShadow)"
      />
      <text x="${tileX + tileSize / 2}" y="${tileTextY}" text-anchor="middle" class="tile-text">
        ${escapeXml(tokenTile)}
      </text>
    `;

  const overflowMarkup = overflowNote
    ? `<text x="${OVERFLOW_NOTE_X}" y="${OVERFLOW_NOTE_Y}" class="overflow-note">${escapeXml(overflowNote)}</text>`
    : "";

  return `
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="${EXPORT_WIDTH}"
      height="${EXPORT_HEIGHT}"
      viewBox="0 0 ${EXPORT_WIDTH} ${EXPORT_HEIGHT}"
    >
      <style>
        .claim {
          fill: rgba(255, 255, 255, 0.92);
          font-family: "JetBrains Mono", "SFMono-Regular", Menlo, Consolas, monospace;
          font-weight: 200;
          text-transform: uppercase;
        }
        .status {
          font-family: "JetBrains Mono", "SFMono-Regular", Menlo, Consolas, monospace;
          font-size: 19px;
          letter-spacing: 1.2px;
          font-weight: 500;
          text-transform: uppercase;
        }
        .token-title {
          fill: rgba(255, 255, 255, 0.95);
          font-family: "Sora", "Manrope", "Avenir Next", "Segoe UI", sans-serif;
          font-size: ${TOKEN_TITLE_FONT_SIZE}px;
          font-weight: 500;
          letter-spacing: 0.18px;
        }
        .tile-text {
          fill: rgba(255, 255, 255, 0.92);
          font-family: "JetBrains Mono", "SFMono-Regular", Menlo, Consolas, monospace;
          font-size: 96px;
          font-weight: 500;
          letter-spacing: 2px;
        }
        .overflow-note {
          fill: rgba(255, 255, 255, 0.6);
          font-family: "JetBrains Mono", "SFMono-Regular", Menlo, Consolas, monospace;
          font-size: 18px;
          letter-spacing: 1.1px;
          text-transform: uppercase;
        }
        .beta-badge {
          fill: rgba(233, 214, 248, 0.95);
          font-family: "JetBrains Mono", "SFMono-Regular", Menlo, Consolas, monospace;
          font-size: 14px;
          font-weight: 600;
          letter-spacing: 1.4px;
          text-transform: uppercase;
        }
      </style>

      <image href="${backgroundDataUrl}" x="0" y="0" width="${EXPORT_WIDTH}" height="${EXPORT_HEIGHT}" />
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
      ${tokenVisual}
      <text
        x="${TOKEN_TITLE_X}"
        y="${tokenCenterY}"
        dominant-baseline="central"
        alignment-baseline="central"
        class="token-title"
      >
        ${escapeXml(tokenDisplay)}
      </text>

      ${rowsMarkup}
      ${overflowMarkup}
    </svg>
  `;
}

async function svgToPngBlob(svg: string): Promise<Blob> {
  const svgBlob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const svgUrl = URL.createObjectURL(svgBlob);

  try {
    const image = new Image();
    image.decoding = "async";

    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Failed to load generated report image"));
      image.src = svgUrl;
    });

    const canvas = document.createElement("canvas");
    canvas.width = EXPORT_WIDTH;
    canvas.height = EXPORT_HEIGHT;

    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Failed to initialize canvas context");
    ctx.drawImage(image, 0, 0, EXPORT_WIDTH, EXPORT_HEIGHT);

    const pngBlob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, "image/png");
    });

    if (!pngBlob) throw new Error("Failed to encode PNG from canvas");
    return pngBlob;
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

export async function generateVerificationReportImage(
  input: ExportVerificationReportImageInput,
): Promise<GeneratedVerificationReportImage> {
  const { token, verification, filenameSymbol } = input;
  const tokenInfo = tokenSymbolForDisplay(token);
  const rows = toRows(verification);
  const totalClaims = verification.verdicts?.length ?? 0;
  const overflowNote = totalClaims > MAX_ROWS ? `SHOWING ${MAX_ROWS} OF ${totalClaims}` : null;

  const [backgroundDataUrl, tokenImageDataUrl] = await Promise.all([
    getReportCardBackgroundDataUrl(),
    fetchTokenImageDataUrl(token.image),
  ]);

  const svg = buildSvg({
    backgroundDataUrl,
    tokenDisplay: tokenInfo.display,
    tokenTile: tokenInfo.tile,
    rows,
    overflowNote,
    tokenImageDataUrl,
  });

  return {
    blob: await svgToPngBlob(svg),
    filename: buildFileName(filenameSymbol ?? tokenInfo.symbol),
  };
}
