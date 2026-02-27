import { Loader2 } from "lucide-react";

import type { ClaimStatus, VerificationResult } from "../../../api/types";
import { Button } from "../../../components/ui/button";
import { cn } from "../../../lib/utils";

interface ClaimVerificationProps {
  /** Full verification result containing verdicts and run metadata. */
  verification: VerificationResult;
  className?: string;
  onExport?: () => void;
  /** When true, the Export button shows a spinner while the report image preloads. */
  isExportLoading?: boolean;
}

const STATUS_UI: Record<ClaimStatus, { label: string; classes: string }> = {
  verified: {
    label: "Verified",
    classes: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
  },
  larp: {
    label: "LARP",
    classes: "border-red-500/35 bg-red-500/10 text-red-300",
  },
  untestable: {
    label: "Untestable",
    classes: "border-white/20 bg-white/5 text-white/72",
  },
  site_not_functioning: {
    label: "Site Not Functioning",
    classes: "border-white/20 bg-white/5 text-white/72",
  },
  inconclusive: {
    label: "Inconclusive",
    classes: "border-purple-400/30 bg-purple-500/8 text-purple-200",
  },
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
  const ui = STATUS_UI[claim.status];
  const evidenceText = simplifyEvidence(claim.evidence, index);

  return (
    <article className="min-w-0 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4
          className={cn(
            "font-mono text-[12px] leading-snug font-semibold break-words text-white uppercase",
            "[overflow-wrap:anywhere]",
          )}
        >
          Claim {String(index + 1).padStart(2, "0")}: {claim.claim}
        </h4>
        <span className={`rounded-md border px-2.5 py-1 text-[11px] font-medium uppercase ${ui.classes}`}>
          {ui.label}
        </span>
      </div>

      <div
        className={cn(
          "min-w-0 rounded-md border border-white/12 bg-[#111111] p-3 text-[10px]",
          "leading-relaxed text-white/66",
        )}
      >
        <p className="[overflow-wrap:anywhere] break-words whitespace-pre-wrap">{evidenceText}</p>
      </div>
    </article>
  );
};

/** Verification results panel styled as final report blocks. */
export const ClaimVerification: React.FC<ClaimVerificationProps> = ({
  verification,
  className,
  onExport,
  isExportLoading,
}) => {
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
      <div className="mb-3 border-t border-white/10" />

      <div className="space-y-4">
        {verification.verdicts.map((claim, index) => (
          <VerdictItem key={`${claim.claim}-${index}`} claim={claim} index={index} />
        ))}
      </div>
    </section>
  );
};
