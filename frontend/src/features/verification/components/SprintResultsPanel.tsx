import { AlertTriangle, Check, ExternalLink, X } from "lucide-react";

import type { SprintCheckResult, SprintCheckStatus, SprintCheckType, SprintResult } from "../../../api/types";
import { cn } from "../../../lib/utils";

interface SprintResultsPanelProps {
  /** Full sprint result from the backend. */
  sprint: SprintResult;
  className?: string;
}

/** Display labels for each check type. */
const CHECK_LABELS: Record<SprintCheckType, string> = {
  ca: "Contract Address",
  social_twitter: "Twitter / X",
};

/** Icon + color configuration for each traffic-light flag. */
const FLAG_CONFIG: Record<SprintCheckStatus, { icon: React.ReactNode; borderClass: string; bgClass: string }> = {
  match: {
    icon: <Check className="h-4 w-4 text-emerald-400" />,
    borderClass: "border-emerald-500/30",
    bgClass: "bg-emerald-500/8",
  },
  mismatch: {
    icon: <X className="h-4 w-4 text-red-400" />,
    borderClass: "border-red-500/30",
    bgClass: "bg-red-500/8",
  },
  not_found: {
    icon: <AlertTriangle className="h-4 w-4 text-amber-400" />,
    borderClass: "border-amber-500/25",
    bgClass: "bg-amber-500/6",
  },
};

/** Text color for the flag label badge. */
const FLAG_TEXT: Record<SprintCheckStatus, string> = {
  match: "text-emerald-300",
  mismatch: "text-red-300",
  not_found: "text-amber-300",
};

/** Display labels for the flag badge. */
const FLAG_LABELS: Record<SprintCheckStatus, string> = {
  match: "Match",
  mismatch: "Mismatch",
  not_found: "Not Found",
};

/** Single check result card with traffic-light color coding. */
const CheckCard: React.FC<{ result: SprintCheckResult }> = ({ result }) => {
  const { icon, borderClass, bgClass } = FLAG_CONFIG[result.status];

  return (
    <article className={cn("rounded-md border p-3", borderClass, bgClass)}>
      {/* Header: check label + status badge */}
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {icon}
          <h4 className="text-xs font-semibold tracking-wide text-white uppercase">{CHECK_LABELS[result.type]}</h4>
        </div>
        <span className={cn("text-[10px] font-medium tracking-widest uppercase", FLAG_TEXT[result.status])}>
          {FLAG_LABELS[result.status]}
        </span>
      </div>

      {/* Summary */}
      <p className="mb-1.5 text-[11px] leading-relaxed text-white/65">{result.summary}</p>

      {/* Expected vs found (for mismatches and matches with specific values) */}
      {result.expected && (
        <div className="space-y-0.5 text-[10px] text-white/50">
          <p>
            <span className="text-white/35">Expected:</span> <span className="font-mono">{result.expected}</span>
          </p>
          {result.found && (
            <p>
              <span className="text-white/35">Found:</span> <span className="font-mono">{result.found}</span>
            </p>
          )}
        </div>
      )}

      {/* Link to the page where it was found */}
      {result.foundOnUrl && (
        <a
          href={result.foundOnUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-1.5 flex items-center gap-1 text-[10px] text-white/40 transition-colors hover:text-white/65"
        >
          <ExternalLink className="h-3 w-3 shrink-0" />
          <span className="truncate">{result.foundOnUrl}</span>
        </a>
      )}
    </article>
  );
};

/**
 * Displays Sprinter scan results as traffic-light check cards.
 * Each check (CA, Twitter/X) shows a green/red/yellow verdict
 * with details about what was expected vs. found.
 */
export const SprintResultsPanel: React.FC<SprintResultsPanelProps> = ({ sprint, className }) => {
  return (
    <section
      className={cn(
        "w-full min-w-0 overflow-hidden rounded-lg border border-white/12 bg-[#111111] p-4 font-mono",
        className,
      )}
    >
      {/* Header */}
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="h-2.5 w-2.5 rounded-full bg-purple-400" />
          <h3 className="text-xs tracking-[0.14em] text-white/64 uppercase">Qualty Sprinter</h3>
        </div>
        <span className="text-[10px] text-white/35">{(sprint.durationMs / 1000).toFixed(1)}s</span>
      </div>
      <div className="mb-3 border-t border-white/10" />

      {/* Error message (e.g. no website) */}
      {sprint.error && (
        <div className="mb-3 rounded-md border border-amber-500/25 bg-amber-500/6 p-3">
          <p className="text-xs text-amber-200/80">{sprint.error}</p>
        </div>
      )}

      {/* Site unreachable notice */}
      {sprint.siteUnreachable && !sprint.error && (
        <div className="mb-3 rounded-md border border-red-500/25 bg-red-500/6 p-3">
          <p className="text-xs text-red-200/80">Website is unreachable (DNS failure, timeout, or Cloudflare block)</p>
        </div>
      )}

      {/* Check cards */}
      {sprint.checks.length > 0 && (
        <div className="space-y-2.5">
          {sprint.checks.map((result) => (
            <CheckCard key={result.type} result={result} />
          ))}
        </div>
      )}

      {/* Pages visited footer */}
      {sprint.pagesVisited.length > 0 && (
        <div className="mt-3 border-t border-white/8 pt-2.5">
          <p className="text-[10px] text-white/30">
            {sprint.pagesVisited.length} page{sprint.pagesVisited.length === 1 ? "" : "s"} scanned
          </p>
        </div>
      )}
    </section>
  );
};
