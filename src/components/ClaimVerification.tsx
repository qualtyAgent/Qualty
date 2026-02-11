import React from "react";
import { VerificationResult, ClaimStatus } from "../api/client";

interface ClaimVerificationProps {
  verification: VerificationResult;
}

const STATUS_CONFIG: Record<ClaimStatus, { label: string; classes: string }> = {
  verified: {
    label: "Verified",
    classes: "bg-green-500/10 text-green-400 border-green-500/20",
  },
  unverified: {
    label: "Unverified",
    classes: "bg-red-500/10 text-red-400 border-red-500/20",
  },
  inconclusive: {
    label: "Inconclusive",
    classes: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  },
};

export const ClaimVerification: React.FC<ClaimVerificationProps> = ({ verification }) => {
  const timeStr = (verification.totalTimeMs / 1000).toFixed(1) + "s";

  return (
    <div className="bg-surface-2 mt-3 rounded-2xl border border-white/[0.08] p-5">
      {verification.error && (
        <div className="mb-3 rounded-lg border border-amber-500/20 bg-amber-500/[0.08] p-2.5 text-[12px] text-amber-400">
          {verification.error}
        </div>
      )}

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-white">Claim Verification</span>
        <span className="text-[11px] text-gray-500">{verification.stepsUsed} steps</span>
        <span className="text-[11px] text-gray-600">·</span>
        <span className="text-[11px] text-gray-500">{timeStr}</span>
      </div>

      <div className="flex flex-col gap-2.5">
        {verification.verified.map((item, i) => {
          const config = STATUS_CONFIG[item.status];

          return (
            <div key={i} className="flex flex-col gap-1">
              <div className="flex items-start gap-2">
                <span
                  className={`flex-shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${config.classes}`}
                >
                  {config.label}
                </span>
                <span className="text-[13px] leading-relaxed text-gray-300">{item.claim}</span>
              </div>
              {item.evidence && (
                <p className="pl-[60px] text-[11px] leading-relaxed text-gray-500 italic">{item.evidence}</p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
