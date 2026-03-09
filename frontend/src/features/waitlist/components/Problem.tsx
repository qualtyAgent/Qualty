import { Activity, FileCode, Wallet, XCircle } from "lucide-react";

/** Problem cards — each describes a common Web3 QA failure. */
const PROBLEMS = [
  { title: "User flows break silently", icon: Activity },
  { title: "UI states desynchronize", icon: FileCode },
  { title: "Wallet connections fail", icon: Wallet },
  { title: "Transactions fail unexpectedly", icon: XCircle },
] as const;

/**
 * Two-column problem statement section.
 * Left: headline + body copy explaining the QA gap.
 * Right: 2×2 grid of problem icon cards.
 */
export const Problem: React.FC = () => (
  <section id="problem" className="border-b border-white/12 py-14 lg:py-24">
    <div className="mx-auto max-w-7xl px-6">
      <div className="grid grid-cols-1 items-start gap-12 lg:grid-cols-2 lg:gap-16">
        {/* Left column — headline + body */}
        <div>
          <h2
            className="site-display-font mb-6 text-[clamp(1.65rem,2.25vw,2.75rem)] leading-[1.12] font-semibold
              tracking-[-0.01em] text-white"
          >
            Shipping fast shouldn't mean shipping broken.
          </h2>
          <div className="site-body-font space-y-4 text-[15px] leading-relaxed text-white/62 md:text-base">
            <p>
              Most Web3 teams ship features without verifying the real user experience. Traditional QA tools cannot test
              wallet interactions, contract calls, or transaction flows.
            </p>
            <p>
              Qualty is being built to test Web3 products the way real users actually interact with them.
            </p>
          </div>
        </div>

        {/* Right column — problem cards */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:gap-4">
          {PROBLEMS.map((item, i) => (
            <div
              key={i}
              className="flex flex-row items-center gap-3.5 rounded-xl border border-white/12 bg-[#111111]/35 px-[18px]
                py-4 md:flex-col md:items-start md:gap-4 md:p-6"
            >
              <item.icon className="h-5 w-5 shrink-0 text-white/40 md:h-6 md:w-6" />
              <span className="site-body-font text-sm leading-snug font-medium text-white/80">{item.title}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  </section>
);
