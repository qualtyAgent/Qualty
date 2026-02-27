import { useEffect, useMemo, useRef } from "react";

import type { CacheStatus, QueueJobSummary, VerificationStatus } from "../../../api/types";
import { cn } from "../../../lib/utils";
import type { VerificationPhase } from "../../verification/types";

interface DashboardActivityPanelProps {
  phase: VerificationPhase;
  verificationStatus?: VerificationStatus;
  jobStatus?: QueueJobSummary["status"] | null;
  cacheStatus?: CacheStatus;
  hasTriggeredSse?: boolean;
  logs?: string[];
  error?: string | null;
  className?: string;
}

/**
 * Appends a line to the updates array only if it differs from the last entry.
 * Prevents consecutive duplicate messages (e.g. from overlapping SSE + state).
 */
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

  const verificationAlreadyQueued = verificationStatus === "queued" && !hasTriggeredSse;
  const usingCachedVerificationReport = cacheStatus === "full_cache" && isCompleted;

  const liveUpdates = useMemo(() => {
    // Backend sends user-friendly messages directly — no parsing needed.
    // Just deduplicate consecutive identical lines as a safety measure.
    const updates: string[] = [];
    for (const line of logs) {
      const trimmed = line.trim();
      if (trimmed) pushUnique(updates, trimmed);
    }

    // Stage 3 (browser verification) runs as a BullMQ job after the SSE
    // stream ends, so its status comes from polling — not SSE. These
    // synthetic messages fill in that gap.
    if (verificationAlreadyQueued) pushUnique(updates, "Verification already queued");
    if (usingCachedVerificationReport) pushUnique(updates, "Using cached verification report");
    if (isQueued && !verificationAlreadyQueued) pushUnique(updates, "Queued for verification");
    if (isRunning) pushUnique(updates, "Verification in progress");
    if (isCompleted) pushUnique(updates, "Verification complete");
    if (error) pushUnique(updates, "Verification failed");

    return updates;
  }, [logs, verificationAlreadyQueued, usingCachedVerificationReport, isQueued, isRunning, isCompleted, error]);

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
