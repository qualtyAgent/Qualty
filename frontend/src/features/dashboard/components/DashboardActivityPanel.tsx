import { useEffect, useMemo, useRef } from "react";

import type { CacheStatus, QueueJobSummary, VerificationStatus } from "../../../api/types";
import { cn } from "../../../lib/utils";
import type { VerificationPhase } from "../../verification/types";

interface DashboardActivityPanelProps {
  phase: VerificationPhase;
  verificationStatus?: VerificationStatus;
  jobStatus?: QueueJobSummary["status"] | null;
  cacheStatus?: CacheStatus;
  hasTwitter?: boolean;
  hasWebsite?: boolean;
  hasTriggeredSse?: boolean;
  logs?: string[];
  error?: string | null;
  className?: string;
}

const parseLogLine = (line: string): string | null => {
  const text = line.trim();
  if (!text) return null;

  let match = text.match(/^Fetched (\d+) raw tweets total/i);
  if (match) return `Fetched ${match[1]} tweets`;

  match = text.match(/^Processing:\s*(\d+) raw tweets → (\d+) unique text tweets/i);
  if (match) return `Prepared ${match[2]} unique tweets for analysis`;

  match = text.match(/^Search found (\d+) tweets, timeline found (\d+) tweets/i);
  if (match) return `Tweet sources loaded (${match[1]} search, ${match[2]} timeline)`;

  match = text.match(/^Found (\d+) cached claim\(s\)/i);
  if (match) return `Using ${match[1]} cached claims`;

  match = text.match(/^Extracted (\d+) claim\(s\)/i);
  if (match) return `${match[1]} claims extracted`;

  match = text.match(/^Verification queued \((\d+) claims\)/i);
  if (match) return `Queued for verification (${match[1]} claims)`;

  if (/^Fetching token metadata/i.test(text)) return "Preparing token data";
  if (/^Token found in cache:/i.test(text)) return "Using cached token data";
  if (/^Found:/i.test(text)) return "Token data ready";
  if (/^Fetching @[\w.]+ profile/i.test(text)) return "Checking social sources";
  if (/^Fetching tweets in /i.test(text)) return "Fetching tweets from X";
  if (/^Sending tweets to LLM/i.test(text)) return "Sending tweets for analysis";
  if (/^LLM:\s*\d+ claims/i.test(text)) return "Analysis response received";
  if (/^No claims extracted/i.test(text)) return "No claims extracted";
  if (/^Verification already queued/i.test(text)) return "Verification already queued";
  if (/^All claims already verified \(cached\)/i.test(text)) return "Using cached verification report";
  if (/^No X\/Twitter linked/i.test(text)) return "No X account linked, claim extraction skipped";
  if (/^No website to verify claims against/i.test(text)) return "No website found, browser verification skipped";

  return null;
};

const toLiveUpdates = (logs: string[]): string[] => {
  const parsed = logs.map(parseLogLine).filter((line): line is string => Boolean(line));
  const collapsed: string[] = [];

  for (const line of parsed) {
    if (collapsed[collapsed.length - 1] === line) continue;
    collapsed.push(line);
  }

  return collapsed.slice(-40);
};

const pushUnique = (updates: string[], line: string): void => {
  if (updates[updates.length - 1] === line) return;
  updates.push(line);
};

/** Terminal-like activity panel with live update stream only. */
export const DashboardActivityPanel: React.FC<DashboardActivityPanelProps> = ({
  phase,
  verificationStatus,
  jobStatus,
  cacheStatus,
  hasTwitter,
  hasWebsite,
  hasTriggeredSse = false,
  logs = [],
  error,
  className,
}) => {
  const isExtracting = phase === "extracting" || verificationStatus === "processing";
  const isQueued = phase === "queued" || verificationStatus === "queued" || jobStatus === "waiting";
  const isRunning = jobStatus === "active";
  const isCompleted = verificationStatus === "completed" || jobStatus === "completed";
  const isLive = isExtracting || isQueued || isRunning;

  const tokenResolved = typeof hasTwitter === "boolean" || typeof hasWebsite === "boolean";
  const noTwitter = tokenResolved && hasTwitter === false;
  const noWebsite = tokenResolved && hasWebsite === false;
  const verificationAlreadyQueued = verificationStatus === "queued" && !hasTriggeredSse;
  const usingCachedVerificationReport = cacheStatus === "full_cache" && isCompleted;

  const liveUpdates = useMemo(() => {
    const updates = toLiveUpdates(logs);

    if (noTwitter) pushUnique(updates, "No X account linked, claim extraction skipped");
    if (!noTwitter && noWebsite) pushUnique(updates, "No website found, browser verification skipped");
    if (verificationAlreadyQueued) pushUnique(updates, "Verification already queued");
    if (usingCachedVerificationReport) pushUnique(updates, "Using cached verification report");

    if (isQueued && !verificationAlreadyQueued) pushUnique(updates, "Queued for verification");
    if (isRunning) pushUnique(updates, "Verification in progress");
    if (isCompleted) pushUnique(updates, "Verification complete");
    if (error) pushUnique(updates, "Verification failed");

    return updates;
  }, [
    logs,
    noTwitter,
    noWebsite,
    verificationAlreadyQueued,
    usingCachedVerificationReport,
    isQueued,
    isRunning,
    isCompleted,
    error,
  ]);

  const streamRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = streamRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [liveUpdates.length]);

  return (
    <div
      className={cn("flex h-full flex-col overflow-hidden rounded-lg border border-white/12 bg-[#111111]", className)}
    >
      <div className="flex items-center gap-2 border-b border-white/10 px-3 py-1.5">
        <span className="font-mono text-[10px] text-white/68">&gt;_</span>
        <p className="font-mono text-[10px] tracking-[0.18em] text-white/56 uppercase">Agent Logs</p>

        {isLive ? (
          <span className="ml-auto inline-flex items-center gap-1 font-mono text-[10px] text-white/62 uppercase">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            Live
          </span>
        ) : null}
      </div>

      <div className="flex-1 px-3 py-2.5">
        <div className="flex h-full flex-col rounded-md border border-white/12 bg-[#111111] p-2.5">
          <p className="font-mono text-[10px] tracking-[0.14em] text-white/45 uppercase">Live Updates</p>

          {liveUpdates.length > 0 ? (
            <div
              ref={streamRef}
              role="log"
              aria-live="polite"
              aria-relevant="additions text"
              className="mt-1.5 flex-1 space-y-1 overflow-y-auto pr-1"
            >
              {liveUpdates.map((message, index) => (
                <p key={`${message}-${index}`} className="font-mono text-[10px] leading-4 text-white/70">
                  <span className="mr-2 text-white/50">&gt;</span>
                  {message}
                </p>
              ))}
            </div>
          ) : (
            <div className="mt-1.5">
              <p className="font-mono text-[10px] text-white/62">No activity yet.</p>
              <p className="mt-1 font-mono text-[10px] text-white/42">
                Start a verification to stream friendly progress updates.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
