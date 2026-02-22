import type { ClaimStatus, VerificationResult } from "../api/types";

interface ClaimVerificationProps {
  verification: VerificationResult;
  label?: string;
}

const STATUS_CONFIG: Record<ClaimStatus, { label: string; classes: string }> = {
  verified: {
    label: "Verified",
    classes: "bg-green-500/10 text-green-400 border-green-500/20",
  },
  larp: {
    label: "LARP",
    classes: "bg-red-500/10 text-red-400 border-red-500/20",
  },
  untestable: {
    label: "Untestable",
    classes: "bg-blue-500/10 text-blue-300 border-blue-500/20",
  },
  site_not_functioning: {
    label: "Website Not Functioning",
    classes: "bg-red-500/12 text-red-300 border-red-500/30",
  },
  inconclusive: {
    label: "Inconclusive",
    classes: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  },
};

export const ClaimVerification: React.FC<ClaimVerificationProps> = ({ verification, label }) => {
  const { metadata } = verification;
  const timeStr = (metadata.totalTimeMs / 1000).toFixed(1) + "s";
  const costStr = metadata.apiCost !== undefined ? `$${metadata.apiCost.toFixed(4)}` : null;

  return (
    <div className="bg-surface-2 mt-3 rounded-2xl border border-white/8 p-5">
      {verification.error && (
        <div className="mb-3 rounded-lg border border-amber-500/20 bg-amber-500/8 p-2.5 text-[12px] text-amber-400">
          {verification.error}
        </div>
      )}

      <div className="mb-3 flex flex-wrap items-center gap-2">
        {label && (
          <span className="rounded-md bg-white/6 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-gray-400">
            {label}
          </span>
        )}
        <span className="text-sm font-semibold text-white">Claim Verification</span>
        <span className="text-[11px] text-gray-500">{metadata.stepsUsed} steps</span>
        <span className="text-[11px] text-gray-600">&middot;</span>
        <span className="text-[11px] text-gray-500">{timeStr}</span>
        {metadata.llmCalls !== undefined && (
          <>
            <span className="text-[11px] text-gray-600">&middot;</span>
            <span className="text-[11px] text-gray-500">{metadata.llmCalls} LLM calls</span>
          </>
        )}
        {costStr && (
          <>
            <span className="text-[11px] text-gray-600">&middot;</span>
            <span className="text-[11px] text-gray-500">{costStr}</span>
          </>
        )}
      </div>

      <div className="flex flex-col gap-2.5">
        {verification.verdicts.map((item, i) => {
          const config = STATUS_CONFIG[item.status];

          return (
            <div key={i} className="flex flex-col gap-1">
              <div className="flex items-start gap-2">
                <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${config.classes}`}>
                  {config.label}
                </span>
                <span className="text-[13px] leading-relaxed text-gray-300">{item.claim}</span>
              </div>
              {item.evidence && (
                <p className="pl-15 text-[11px] leading-relaxed text-gray-500 italic">{item.evidence}</p>
              )}
              {(item.reasonCode || item.confidence !== undefined || item.preconditionsMissing?.length) && (
                <div className="flex flex-wrap items-center gap-2 pl-15 text-[11px] text-gray-500">
                  {item.reasonCode && <span>Reason: {item.reasonCode}</span>}
                  {item.confidence !== undefined && (
                    <>
                      {item.reasonCode && <span className="text-gray-600">&middot;</span>}
                      <span>Confidence: {(item.confidence * 100).toFixed(0)}%</span>
                    </>
                  )}
                  {item.preconditionsMissing?.length ? (
                    <>
                      {(item.reasonCode || item.confidence !== undefined) && (
                        <span className="text-gray-600">&middot;</span>
                      )}
                      <span>Missing: {item.preconditionsMissing.join("; ")}</span>
                    </>
                  ) : null}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
