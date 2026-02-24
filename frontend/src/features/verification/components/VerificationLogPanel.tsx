import { useEffect, useRef } from "react";

import { ScrollArea } from "../../../components/ui/scroll-area";
import type { VerificationPhase } from "../types";

interface VerificationLogPanelProps {
  /** Accumulated SSE log lines from the backend. */
  logs: string[];
  /** `true` while the SSE stream is in progress. */
  loading: boolean;
  /** Current pipeline phase — drives the spinner label. */
  phase: VerificationPhase;
}

/** Maps each pipeline phase to the spinner label shown while loading. */
const PHASE_LABELS: Record<VerificationPhase, string> = {
  idle: "",
  verifying: "Verifying token...",
  done: "",
};

/**
 * Unified log panel for the verification pipeline.
 *
 * Displays streaming SSE log lines from the backend in a single
 * scrollable panel. Auto-scrolls to the bottom as new lines arrive.
 */
export const VerificationLogPanel: React.FC<VerificationLogPanelProps> = ({ logs, loading, phase }) => {
  // Ref used to scroll the panel to the bottom when new logs arrive
  const logEndRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to the latest log line whenever the logs array changes
  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs]);

  // Don't render anything if there are no logs yet
  if (logs.length === 0) {
    return null;
  }

  return (
    <div className="bg-surface-2 mb-4 rounded-xl border border-white/6 p-4">
      {/* Header — shows spinner + phase label while loading, line count when done */}
      <div className="mb-3 flex items-center gap-2">
        {loading ? (
          <>
            <span className="h-2 w-2 rounded-full bg-purple-400" />
            <span className="text-[11px] font-medium text-white/65">{PHASE_LABELS[phase]}</span>
          </>
        ) : (
          <span className="text-[11px] text-white/45">Log ({logs.length} lines)</span>
        )}
      </div>

      {/* Scrollable log area — shadcn ScrollArea for consistent cross-platform scrollbars */}
      <ScrollArea className="max-h-72">
        {logs.map((line, index) => (
          <div key={index} className="font-mono text-[11px] leading-5 text-gray-500">
            <span className="mr-2 text-gray-600/60 select-none">{String(index + 1).padStart(2, "0")}</span>
            {line}
          </div>
        ))}
        <div ref={logEndRef} />
      </ScrollArea>
    </div>
  );
};
