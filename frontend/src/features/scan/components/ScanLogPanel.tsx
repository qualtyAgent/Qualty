import React, { useEffect, useRef } from "react";

// ============================================
// ScanLogPanel.tsx — Unified log panel for the scan pipeline
// ============================================
// Displays streaming log lines from both Phase 1 (token check) and
// Phase 2 (browser verification) in a single scrollable panel.
// Auto-scrolls to the bottom as new lines arrive.


import type { ScanPhase } from "../hooks/useScan";

interface ScanLogPanelProps {
  logs: string[];
  loading: boolean;
  phase: ScanPhase;
}

// Map phase to the spinner label shown while loading
const PHASE_LABELS: Record<ScanPhase, string> = {
  idle: "",
  tokenCheck: "Checking token...",
  browserVerify: "Verifying claims...",
  done: "",
};

export const ScanLogPanel: React.FC<ScanLogPanelProps> = ({ logs, loading, phase }) => {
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

      {/* Scrollable log area — each line is numbered and monospaced */}
      <div className="custom-scrollbar max-h-72 overflow-y-auto">
        {logs.map((line, index) => (
          <div key={index} className="font-mono text-[11px] leading-5 text-gray-500">
            <span className="mr-2 text-gray-600/60 select-none">{String(index + 1).padStart(2, "0")}</span>
            {line}
          </div>
        ))}
        <div ref={logEndRef} />
      </div>
    </div>
  );
};
