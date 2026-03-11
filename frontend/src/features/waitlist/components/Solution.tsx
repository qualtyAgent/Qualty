/** Solution cards — each describes a Qualty verification capability. */
const SOLUTIONS = [
  { title: "User flow verification", desc: "Navigates complex dApps and verifies features across multiple pages." },
  {
    title: "UI state validation",
    desc: "Detects clipped or broken interface components after blockchain interactions.",
  },
  {
    title: "Wallet & transaction flows",
    desc: "Connects wallets (Phantom, MetaMask), signs transactions, and tests contract calls.",
  },
  {
    title: "Feature functionality",
    desc: "Checks if the intended outcome actually happened onchain and updated the UI.",
  },
  {
    title: "Frontend & blockchain consistency",
    desc: "Handles RPC inconsistencies, gas estimation issues, and delayed rendering.",
  },
  { title: "Evidence-based reports", desc: "Provides transaction logs, DOM snapshots, and screenshots." },
] as const;

/**
 * Solution section — "Full product QA — adapted for onchain systems."
 * Presents three verification layers (checkmarks) and six numbered capability cards.
 */
export const Solution: React.FC = () => (
  <section id="solution" className="relative overflow-hidden border-b border-white/12 py-14 lg:py-24">
    {/* Decorative blurred purple circle */}
    <div
      className="bg-brand/8 pointer-events-none absolute top-1/2 right-0 h-[600px] w-[600px] translate-x-1/3
        -translate-y-1/2 rounded-full blur-[120px]"
    />

    <div className="relative z-10 mx-auto max-w-7xl px-4 sm:px-6 md:px-8">
      {/* Header + three verification layers */}
      <div className="mb-10 max-w-2xl lg:mb-12">
        <h2
          className="site-display-font mb-6 text-[clamp(1.65rem,2.25vw,2.75rem)] leading-[1.12] font-semibold
            tracking-[-0.01em] text-white"
        >
          Full product QA — adapted for Web3.
        </h2>
        <p className="site-body-font mb-6 text-[15px] leading-relaxed text-white/62 md:text-base">
          Qualty verifies your product across three critical layers:
        </p>

        <ul className="site-body-font mb-6 list-none space-y-3 text-[15px] leading-relaxed text-white/62 md:text-base">
          <li className="flex gap-3">
            <span>
              <strong className="font-medium text-white">Product functionality</strong> — Do features actually work when
              used?
            </span>
          </li>
          <li className="flex gap-3">
            <span>
              <strong className="font-medium text-white">Interface state</strong> — Does the UI render correctly after
              each interaction?
            </span>
          </li>
          <li className="flex gap-3">
            <span>
              <strong className="font-medium text-white">Onchain interaction</strong> — Do wallet connections,
              transactions, and contract calls behave correctly?
            </span>
          </li>
        </ul>
      </div>

      {/* Six numbered capability cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:gap-4 lg:grid-cols-3">
        {SOLUTIONS.map((item, i) => (
          <div
            key={i}
            className="group bg-surface-0 rounded-xl border border-white/15 px-[18px] py-4 transition-colors
              hover:bg-[#111111]/35 md:p-6"
          >
            <div className="flex items-start gap-3.5 md:block md:gap-0">
              {/* Numbered badge */}
              <div
                className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border
                  border-white/15 bg-[#111111]/55 transition-colors group-hover:bg-white/10 md:mt-0 md:mb-6 md:h-10
                  md:w-10 md:rounded-lg"
              >
                <span className="font-mono text-[11px] text-white/62 md:text-sm">0{i + 1}</span>
              </div>
              <div>
                <h3
                  className="site-header-font mb-1 text-[clamp(1rem,1.05vw,1.3rem)] leading-snug font-semibold
                    text-white md:mb-2"
                >
                  {item.title}
                </h3>
                <p className="site-body-font text-[clamp(0.9rem,0.86vw,1rem)] leading-[1.55] text-white/58">
                  {item.desc}
                </p>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  </section>
);
