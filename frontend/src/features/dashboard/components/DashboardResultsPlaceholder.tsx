/**
 * Full dashboard analysis placeholders shown before verification data exists.
 */
export const DashboardResultsPlaceholder: React.FC = () => {
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 lg:grid-cols-[0.34fr_0.66fr] lg:items-stretch lg:gap-5">
        <section className="h-full rounded-lg border border-white/12 bg-[#111111] p-4">
          <div className="mb-2.5 flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-white/25" />
            <p className="font-mono text-xs tracking-[0.14em] text-white/52 uppercase">Token Overview</p>
          </div>
          <div className="rounded-md border border-white/12 bg-[#111111] p-3">
            <p className="text-xs text-white/65">No verification yet.</p>
            <p className="mt-1 text-xs text-white/42">
              Token metadata will appear here after you verify a contract.
            </p>
          </div>
        </section>

        <section className="h-full rounded-lg border border-white/12 bg-[#111111] p-4">
          <div className="mb-2.5 flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-white/25" />
            <p className="font-mono text-xs tracking-[0.14em] text-white/52 uppercase">1. Extracted Claims</p>
          </div>
          <div className="mb-3 border-t border-white/10" />
          <div className="grid gap-2 md:grid-cols-3">
            <div className="rounded-md border border-white/12 bg-[#111111] p-3 text-xs text-white/42">
              Claim 01 placeholder
            </div>
            <div className="rounded-md border border-white/12 bg-[#111111] p-3 text-xs text-white/42">
              Claim 02 placeholder
            </div>
            <div className="rounded-md border border-white/12 bg-[#111111] p-3 text-xs text-white/42">
              Claim 03 placeholder
            </div>
          </div>
        </section>
      </div>

      <div className="grid gap-4 lg:grid-cols-[0.34fr_0.66fr] lg:items-stretch lg:gap-5">
        <section className="h-full rounded-lg border border-white/12 bg-[#111111] p-4">
          <div className="mb-2.5 flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-white/25" />
            <p className="font-mono text-xs tracking-[0.14em] text-white/52 uppercase">Agent Activity</p>
          </div>
          <div className="min-h-[16rem] rounded-md border border-white/12 bg-[#111111] p-3">
            <p className="text-xs text-white/65">No activity yet.</p>
            <p className="mt-1 text-xs text-white/42">
              Live extraction and queue updates appear here during verification.
            </p>
          </div>
        </section>

        <section className="h-full rounded-lg border border-white/12 bg-[#111111] p-4">
          <div className="mb-2.5 flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-white/25" />
            <p className="font-mono text-xs tracking-[0.14em] text-white/52 uppercase">2. Verification Results</p>
          </div>
          <div className="mb-3 border-t border-white/10" />
          <div className="rounded-md border border-white/12 bg-[#111111] p-3">
            <p className="text-xs text-white/65">No verification report yet.</p>
            <p className="mt-1 text-xs text-white/42">
              Submit a contract address to run analysis. Verified and risky claims will appear here.
            </p>
          </div>
        </section>
      </div>
    </div>
  );
};
