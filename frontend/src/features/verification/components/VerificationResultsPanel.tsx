import { Info, Loader2 } from "lucide-react";

import type { ClaimStatus, VerificationResult } from "../../../api/types";
import type { StatusBadgeVariant } from "../../../components/StatusBadge";
import { StatusBadge } from "../../../components/StatusBadge";
import { Button } from "../../../components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/utils";

interface VerificationResultsPanelProps {
  /** Full verification result containing verdicts and run metadata. */
  verification: VerificationResult;
  className?: string;
  onExport?: () => void;
  /** When true, the Export button shows a spinner while the report image preloads. */
  isExportLoading?: boolean;
}

/** Maps claim verdict statuses to badge color variants and display labels. */
const STATUS_CONFIG: Record<ClaimStatus, { variant: StatusBadgeVariant; label: string }> = {
  verified: { variant: "success", label: "Verified" },
  broken: { variant: "warning", label: "Broken" },
  larp: { variant: "danger", label: "LARP" },
  untestable: { variant: "muted", label: "Untestable" },
  site_not_functioning: { variant: "muted", label: "Site Not Functioning" },
  inconclusive: { variant: "purple", label: "Inconclusive" },
};

const LONG_ATOM_THRESHOLD = 96;
const LONG_ATOM_HEAD = 14;
const LONG_ATOM_TAIL = 10;
const LONG_ATOM_REGEX = /[A-Za-z0-9+/_=-]{96,}/g;

const shortenLongAtoms = (text: string): string =>
  text.replace(LONG_ATOM_REGEX, (atom) =>
    atom.length < LONG_ATOM_THRESHOLD ? atom : `${atom.slice(0, LONG_ATOM_HEAD)}...${atom.slice(-LONG_ATOM_TAIL)}`,
  );

const extractTransactionId = (text: string): string | null => {
  const patterns = [
    /"signature"\s*:\s*"([^"]{20,})"/i,
    /\bsignature\s*[:=]\s*["']?([A-Za-z0-9]{20,})/i,
    /\btx(?:id|hash)?\s*[:=]\s*["']?([A-Za-z0-9]{20,})/i,
    /\/tx\/([A-Za-z0-9]{20,})/i,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) return match[1];
  }

  return null;
};

const extractField = (text: string, field: string): string | null => {
  const quoted = text.match(new RegExp(`"${field}"\\s*:\\s*"([^"]+)"`, "i"));
  if (quoted?.[1]) return quoted[1];

  return null;
};

const extractNumericField = (text: string, field: string): string | null => {
  const quoted = text.match(new RegExp(`"${field}"\\s*:\\s*"?(\\d+(?:\\.\\d+)?)"?`, "i"));
  if (quoted?.[1]) return quoted[1];
  return null;
};

const extractHttpStatus = (text: string): string | null => {
  const match = text.match(/\bHTTP\s+(\d{3})\b/i) ?? text.match(/\bstatus(?:\s*code)?\s*[:=]?\s*(\d{3})\b/i);
  return match?.[1] ?? null;
};

const extractEndpoint = (text: string): string | null => {
  const match = text.match(/https?:\/\/[^\s"'|]+/i);
  if (!match?.[0]) return null;

  try {
    const parsed = new URL(match[0]);
    return `${parsed.host}${parsed.pathname}`;
  } catch {
    return match[0];
  }
};

const abbreviate = (value: string, start = 4, end = 4): string => {
  if (value.length <= start + end + 3) return value;
  return `${value.slice(0, start)}...${value.slice(-end)}`;
};

const formatRawAmount = (amount: string): string => {
  if (!/^\d+(\.\d+)?$/.test(amount)) return amount;
  const [whole, fraction] = amount.split(".");
  const formattedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction ? `${formattedWhole}.${fraction}` : formattedWhole;
};

const isRawTransactionPayload = (text: string): boolean =>
  /(swaptransaction|inputmint|outputmint|inamount|outamount|platformfeebps|slippagebps|sign with your wallet)/i.test(
    text,
  );

const isFailurePayload = (text: string): boolean =>
  new RegExp(
    [
      "error",
      "failed",
      "failure",
      "unavailable",
      "rejected",
      "timeout",
      "denied",
      "insufficient",
      "server error",
      "execution_attempted",
      "http\\s*[45]\\d{2}",
    ].join("|"),
    "i",
  ).test(text);

const simplifyClaim2SuccessPayload = (text: string): string => {
  const prefix = text
    .split("{")[0]
    ?.trim()
    .replace(/\|\s*$/, "");
  const httpStatus = extractHttpStatus(text);
  const endpoint = extractEndpoint(text);
  const txId = extractTransactionId(text);
  const inputMint = extractField(text, "inputMint");
  const outputMint = extractField(text, "outputMint");
  const inAmount = extractNumericField(text, "inAmount");
  const outAmount = extractNumericField(text, "outAmount");

  const details: string[] = [];
  if (httpStatus) details.push(`HTTP ${httpStatus}`);
  if (endpoint) details.push(`Endpoint ${endpoint}`);
  details.push(`Tx ID ${txId ?? "not provided"}`);
  if (inputMint || outputMint) {
    const fromMint = (inputMint && abbreviate(inputMint)) || "?";
    const toMint = (outputMint && abbreviate(outputMint)) || "?";
    details.push(`Route ${fromMint} -> ${toMint}`);
  }
  if (inAmount) details.push(`Input ${formatRawAmount(inAmount)} raw units`);
  if (outAmount) details.push(`Quoted output ${formatRawAmount(outAmount)} raw units`);

  const head = prefix && prefix.length > 0 ? `${prefix}. ` : "";
  return `${head}${details.join(" | ")}. Raw transaction payload hidden.`;
};

const simplifyEvidence = (evidence: string | null | undefined, claimIndex: number): string => {
  const text = evidence?.trim();
  if (!text) return "No evidence text available for this verdict.";

  // Claim 2 only: simplify successful raw transaction payloads.
  // Keep failures raw for debugging, and keep all other claims raw.
  if (claimIndex === 1 && isRawTransactionPayload(text) && !isFailurePayload(text)) {
    return shortenLongAtoms(simplifyClaim2SuccessPayload(text));
  }

  return shortenLongAtoms(text);
};

const VerdictItem: React.FC<{
  claim: VerificationResult["verdicts"][number];
  index: number;
}> = ({ claim, index }) => {
  const { variant, label } = STATUS_CONFIG[claim.status];
  const evidenceText = simplifyEvidence(claim.evidence, index);

  return (
    <article className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pl-1">
        <h4
          className={cn(
            "warp-break-word font-mono text-[12px] leading-snug font-semibold text-white uppercase",
            "wrap-anywhere",
          )}
        >
          Claim {String(index + 1).padStart(2, "0")}: {claim.claim}
        </h4>
        <StatusBadge variant={variant} className="px-2.5 py-1 text-[11px] uppercase">
          {label}
        </StatusBadge>
      </div>

      <div
        className={cn(
          "min-w-0 rounded-md border border-white/12 bg-[#111111] p-3 text-[10px]",
          "leading-relaxed text-white/66",
        )}
      >
        <p className="warp-break-word wrap-anywhere whitespace-pre-wrap">{evidenceText}</p>
      </div>
    </article>
  );
};

/** Shows when any claim targets an external platform (game server, Discord bot, browser extension, etc.). */
const ExternalPlatformHint: React.FC = () => (
  <div
    className={cn(
      "flex items-start gap-2.5 rounded-md border border-blue-500/20 bg-blue-500/5 px-3 py-2.5",
      "text-[11px] leading-relaxed text-blue-200/80",
    )}
  >
    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-400/70" />
    <p>
      Qualty can only verify features accessible in a web browser. External platforms (game servers, bots, mobile apps,
      browser extensions) are marked untestable — support for these is planned for a future version.
    </p>
  </div>
);

/** Shows when any claim is blocked by an unpassable CAPTCHA on the login/register flow. */
const CaptchaBlockedHint: React.FC = () => (
  <div
    className={cn(
      "flex items-start gap-2.5 rounded-md border border-orange-500/20 bg-orange-500/5 px-3 py-2.5",
      "text-[11px] leading-relaxed text-orange-200/80",
    )}
  >
    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-orange-400/70" />
    <p>
      This site requires login to access features, but the login flow is protected by a CAPTCHA that Qualty cannot
      bypass. Features behind this auth wall are marked untestable — this does not mean they are fake.
    </p>
  </div>
);

/** Shows when any claim was marked untestable due to wallet budget limits. */
const BudgetLimitHint: React.FC = () => (
  <div
    className={cn(
      "flex items-start gap-2.5 rounded-md border border-amber-500/20 bg-amber-500/5 px-3 py-2.5",
      "text-[11px] leading-relaxed text-amber-200/80",
    )}
  >
    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400/70" />
    <p>
      During beta, Qualty&apos;s verification wallet is limited to 0.1 SOL per scan. Features that require larger
      transactions (minting, staking, etc.) are returned as untestable — this does not mean the feature is fake.
    </p>
  </div>
);

/** Verification results panel styled as final report blocks. */
export const VerificationResultsPanel: React.FC<VerificationResultsPanelProps> = ({
  verification,
  className,
  onExport,
  isExportLoading,
}) => {
  // Show the budget hint if any claim was marked untestable because the wallet couldn't afford
  // the required on-chain operation (e.g., 0.4 SOL mint fee with only 0.1 SOL available).
  const hasBudgetLimitedClaim = verification.verdicts.some((v) => v.reasonCode === "WALLET_BUDGET_EXCEEDED");
  const hasExternalPlatformClaim = verification.verdicts.some((v) => v.reasonCode === "EXTERNAL_PLATFORM");
  const hasCaptchaBlockedClaim = verification.verdicts.some((v) => v.reasonCode === "CAPTCHA_BLOCKED");

  return (
    <section
      className={cn(
        "w-full min-w-0 overflow-hidden rounded-lg border border-white/12 bg-[#111111] p-4 font-mono",
        className,
      )}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="h-2 w-2 rounded-full bg-white/35" />
          <h3 className="text-xs tracking-[0.14em] text-white/64 uppercase">2. Verification Results</h3>
        </div>
        <div className="flex items-center gap-2">
          {/* Opens Discord so users can submit a ticket if they disagree with results */}
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  asChild
                  className={cn(
                    "rounded-md border border-white/20 bg-white/5 px-2.5 py-1 font-mono",
                    "text-xs tracking-[0.12em] text-white/60 uppercase",
                    "cursor-pointer transition-all duration-150",
                    "hover:border-white/35 hover:bg-white/10 hover:text-white/80",
                  )}
                >
                  <a href="https://discord.gg/qualty" target="_blank" rel="noopener noreferrer">
                    Report a Problem
                  </a>
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                Do not agree with the results? Submit a ticket via our Discord
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>

          {onExport ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={onExport}
              disabled={isExportLoading}
              className={cn(
                "border-brand/45 bg-brand/12 rounded-md border px-2.5 py-1 font-mono",
                "text-xs tracking-[0.12em] text-purple-200 uppercase",
                "cursor-pointer transition-all duration-150",
                "hover:border-brand/60 hover:bg-brand/20 hover:text-purple-100",
                "disabled:cursor-default disabled:opacity-70",
              )}
            >
              {isExportLoading ? (
                <span className="flex items-center gap-1.5">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Loading
                </span>
              ) : (
                "Export"
              )}
            </Button>
          ) : null}
        </div>
      </div>
      <div className="mb-3 border-t border-white/10" />

      <div className="space-y-4">
        {hasExternalPlatformClaim ? <ExternalPlatformHint /> : null}
        {hasCaptchaBlockedClaim ? <CaptchaBlockedHint /> : null}
        {hasBudgetLimitedClaim ? <BudgetLimitHint /> : null}

        {verification.verdicts.map((claim, index) => (
          <VerdictItem key={`${claim.claim}-${index}`} claim={claim} index={index} />
        ))}
      </div>
    </section>
  );
};
