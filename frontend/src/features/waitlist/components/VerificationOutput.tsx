import { Blocks } from "lucide-react";

import { cn } from "@/lib/utils";

/** Sample verification log cards — each shows a feature name + reason/evidence + status. */
const OUTPUT_CARDS = [
  {
    logFile: "agent-task-01.log",
    feature: "Token Mint",
    label: "Reason",
    detail: "Transaction reverted during contract call.",
    status: "BROKEN",
    statusColor: "text-red-400",
    statusBg: "bg-red-400/10",
    dotColor: "bg-red-500/20 border-red-500/50",
  },
  {
    logFile: "agent-task-02.log",
    feature: "Dashboard Portfolio View",
    label: "Reason",
    detail: "UI elements overlap after wallet connection.",
    status: "BROKEN",
    statusColor: "text-red-400",
    statusBg: "bg-red-400/10",
    dotColor: "bg-red-500/20 border-red-500/50",
  },
  {
    logFile: "agent-task-03.log",
    feature: "Governance Voting",
    label: "Evidence",
    detail: "Transaction confirmed and UI state updated correctly.",
    status: "VERIFIED",
    statusColor: "text-emerald-400",
    statusBg: "bg-emerald-400/10",
    dotColor: "bg-emerald-500/20 border-emerald-500/50",
  },
  {
    logFile: "agent-task-04.log",
    feature: "Staking Deposit",
    label: "Reason",
    detail: "Success state not rendered after transaction confirmation.",
    status: "BROKEN",
    statusColor: "text-red-400",
    statusBg: "bg-red-400/10",
    dotColor: "bg-red-500/20 border-red-500/50",
  },
] as const;

/**
 * 2×2 grid of log-style sample result cards with monospace content.
 * Each card has a colored status dot, log file name, and a status pill.
 */
export const VerificationOutput: React.FC = () => (
  <section className="border-b border-white/12 bg-[#111111]/20 py-14 lg:py-24">
    <div className="mx-auto max-w-7xl px-4 sm:px-6 md:px-8">
      {/* Header row — title on the left, tagline pill on the right */}
      <div className="mb-10 flex flex-col justify-between gap-4 md:flex-row md:items-end lg:mb-12">
        <div>
          <h2
            className="site-display-font mb-2 text-[clamp(1rem,0.98vw,1.24rem)] leading-[1.15] font-semibold
              tracking-[-0.01em] text-white"
          >
            Verification Output
          </h2>
          <p className="font-mono text-[10px] tracking-[0.2em] text-white/45 uppercase md:text-xs">
            Verify what actually works.
          </p>
        </div>
        <div
          className="inline-flex items-center gap-2 self-start rounded-lg border border-white/15 bg-[#111111]/55 px-3
            py-1.5 font-mono text-[10px] text-white/62 md:self-auto md:text-xs"
        >
          <Blocks className="h-3.5 w-3.5 shrink-0" />
          <span>QA built for the realities of Web3 applications.</span>
        </div>
      </div>

      {/* 2×2 card grid */}
      <div className="grid grid-cols-1 gap-4 md:gap-6 lg:grid-cols-2">
        {OUTPUT_CARDS.map((card, i) => (
          <div key={i} className="flex flex-col overflow-hidden rounded-xl border border-white/15 bg-[#111111]/55">
            {/* Card header — dot + log file + status pill */}
            <div className="flex items-center justify-between border-b border-white/15 bg-[#111111]/35 px-4 py-3">
              <div className="flex items-center gap-2">
                <div className={`h-2.5 w-2.5 shrink-0 rounded-full border ${card.dotColor}`} />
                <span className="truncate font-mono text-[10px] text-white/62 md:text-xs">{card.logFile}</span>
              </div>
              <span
                className={`shrink-0 rounded px-2 py-0.5 font-mono text-[10px] md:text-xs ${card.statusColor}
                ${card.statusBg}`}
              >
                {card.status}
              </span>
            </div>

            {/* Card body — feature + reason/evidence */}
            <div
              className={cn(
                "flex flex-1 flex-col gap-3 p-4 font-mono text-xs wrap-break-word",
                "md:gap-4 md:p-5 md:text-sm",
              )}
            >
              <div>
                <span className="text-white/40">Feature:</span> <span className="text-white/90">{card.feature}</span>
              </div>
              <div>
                <span className="text-white/40">{card.label}:</span>{" "}
                <span className={card.statusColor}>{card.detail}</span>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  </section>
);
