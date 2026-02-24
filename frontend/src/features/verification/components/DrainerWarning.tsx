import type { DrainReport } from "../../../api/types";
import { lamportsToSol } from "../../../utils/string";

interface DrainerWarningProps {
  /** The drain report containing balance data and metadata */
  drainReport: DrainReport;
}

/**
 * Prominent drainer alert card.
 *
 * Displayed above claim results when the investigation wallet was drained
 * during browser verification. Uses danger colors (red) instead of brand
 * purple to clearly communicate threat severity.
 */
export const DrainerWarning: React.FC<DrainerWarningProps> = ({ drainReport }) => {
  const startingSol = lamportsToSol(drainReport.startingBalanceLamports);
  const endingSol = lamportsToSol(drainReport.endingBalanceLamports);
  const drainedSol = lamportsToSol(drainReport.amountDrainedLamports);

  return (
    <div role="alert" aria-live="assertive" className="mb-5 rounded-xl border-2 border-red-500/50 bg-red-950/20 p-5">
      <div className="mb-4 flex items-center gap-3">
        <span className="relative flex h-3 w-3 shrink-0">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-75" />
          <span className="relative inline-flex h-3 w-3 rounded-full bg-red-500" />
        </span>

        <h3 className="text-lg font-bold tracking-wide text-red-300 uppercase">Drainer Detected</h3>
      </div>

      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-white/8 bg-black/30 p-3">
          <div className="mb-1 text-[10px] font-medium tracking-wider text-white/50 uppercase">Starting Balance</div>
          <div className="text-sm font-semibold text-white">{startingSol} SOL</div>
        </div>

        <div className="rounded-lg border border-white/8 bg-black/30 p-3">
          <div className="mb-1 text-[10px] font-medium tracking-wider text-white/50 uppercase">Ending Balance</div>
          <div className="text-sm font-semibold text-white">{endingSol} SOL</div>
        </div>

        {/* Red border + background to draw attention to the key metric */}
        <div className="rounded-lg border border-red-500/25 bg-red-950/30 p-3">
          <div className="mb-1 text-[10px] font-medium tracking-wider text-red-300/70 uppercase">Amount Drained</div>
          <div className="text-sm font-bold text-red-300">{drainedSol} SOL</div>
        </div>
      </div>

      {drainReport.tokensDrained && (
        <div className="mb-3 rounded-lg border border-red-500/20 bg-red-950/15 px-3 py-2 text-[12px] text-red-300/80">
          SPL tokens were also drained from the investigation wallet.
        </div>
      )}

      <p className="text-[12px] leading-relaxed text-white/50">
        This site drained the investigation wallet beyond approved transaction costs. This is a confirmed drainer — all
        claims have been automatically marked as LARP.
      </p>
    </div>
  );
};
