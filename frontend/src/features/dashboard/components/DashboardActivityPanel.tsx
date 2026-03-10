import { useEffect, useRef } from "react";

import { cn } from "../../../lib/utils";

interface DashboardActivityPanelProps {
  /** Log lines to display in the terminal. Each page builds its own updates array. */
  updates: string[];
  /** Shows a green "Live" indicator in the header when true. */
  isLive: boolean;
  className?: string;
}

/**
 * Terminal-like activity panel that displays a scrollable list of log lines.
 *
 * Pure presentational component — each page builds its own `updates` array
 * with context-appropriate messages (full-scan job progress vs. sprinter logs).
 */
export const DashboardActivityPanel: React.FC<DashboardActivityPanelProps> = ({ updates, isLive, className }) => {
  // Auto-scroll to the bottom when new lines appear
  const streamRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = streamRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [updates.length]);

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

          {updates.length > 0 ? (
            <div
              ref={streamRef}
              role="log"
              aria-live="polite"
              aria-relevant="additions text"
              className="mt-1.5 flex-1 space-y-1 overflow-y-auto pr-1"
            >
              {updates.map((message, index) => (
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
