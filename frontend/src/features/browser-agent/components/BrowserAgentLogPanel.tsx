import React, { useEffect, useRef } from "react";

interface BrowserAgentLogPanelProps {
  logs: string[];
  loading: boolean;
}

export const BrowserAgentLogPanel: React.FC<BrowserAgentLogPanelProps> = ({ logs, loading }) => {
  const logEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs]);

  if (logs.length === 0) {
    return null;
  }

  return (
    <div className="bg-surface-2 mb-4 rounded-xl border border-white/6 p-4">
      <div className="mb-3 flex items-center gap-2">
        {loading ? (
          <>
            <div
              className="border-surface-3 border-t-brand h-3.5 w-3.5 animate-[spin_0.8s_linear_infinite] rounded-full
                border-2"
            />
            <span className="text-[11px] font-medium text-gray-400">Processing...</span>
          </>
        ) : (
          <span className="text-[11px] text-gray-500">Log ({logs.length} lines)</span>
        )}
      </div>

      <div className="custom-scrollbar max-h-55 overflow-y-auto">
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
