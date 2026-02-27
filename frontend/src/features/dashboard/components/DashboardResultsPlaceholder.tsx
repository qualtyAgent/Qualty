import { SectionPanel } from "../../../components/SectionPanel";

/**
 * Full dashboard analysis placeholders shown before verification data exists.
 */
export const DashboardResultsPlaceholder: React.FC = () => {
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 lg:grid-cols-[0.34fr_0.66fr] lg:items-stretch lg:gap-5">
        <SectionPanel title="Token Overview" className="h-full">
          <div className="bg-surface-1 rounded-md border border-white/12 p-3">
            <p className="text-xs text-white/65">No verification yet.</p>
            <p className="mt-1 text-xs text-white/42">Token metadata will appear here after you verify a contract.</p>
          </div>
        </SectionPanel>

        <SectionPanel title="1. Extracted Claims" hasDivider className="h-full">
          <div className="grid gap-2 md:grid-cols-3">
            <div className="bg-surface-1 rounded-md border border-white/12 p-3 text-xs text-white/42">Claim 01</div>
            <div className="bg-surface-1 rounded-md border border-white/12 p-3 text-xs text-white/42">Claim 02</div>
            <div className="bg-surface-1 rounded-md border border-white/12 p-3 text-xs text-white/42">Claim 03</div>
          </div>
        </SectionPanel>
      </div>

      <div className="grid gap-4 lg:grid-cols-[0.34fr_0.66fr] lg:items-stretch lg:gap-5">
        <SectionPanel title="Agent Activity" className="h-full">
          <div className="bg-surface-1 min-h-64 rounded-md border border-white/12 p-3">
            <p className="text-xs text-white/65">No activity yet.</p>
            <p className="mt-1 text-xs text-white/42">
              Live extraction and queue updates appear here during verification.
            </p>
          </div>
        </SectionPanel>

        <SectionPanel title="2. Verification Results" hasDivider className="h-full">
          <div className="bg-surface-1 rounded-md border border-white/12 p-3">
            <p className="text-xs text-white/65">No verification report yet.</p>
            <p className="mt-1 text-xs text-white/42">
              Submit a contract address to run analysis. Verified and risky claims will appear here.
            </p>
          </div>
        </SectionPanel>
      </div>
    </div>
  );
};
