import { Check, Play, RefreshCw, Shield, Target } from "lucide-react";

/** Pricing-style tier cards — each describes a QA mode with feature bullets. */
const TIERS = [
  {
    title: "Single Run QA",
    desc: "Run a full automated QA scan on demand.",
    icon: Play,
    features: [
      "End-to-end product flow testing",
      "Wallet connection verification",
      "Transaction execution checks",
      "Evidence-based test reports",
    ],
  },
  {
    title: "Feature Testing",
    desc: "Test specific product flows during development.",
    icon: Target,
    features: [
      "Target individual dApp features",
      "Simulate real user interactions",
      "Verify UI and blockchain states",
      "Detect broken feature flows",
    ],
  },
  {
    title: "Continuous QA",
    desc: "Continuously verify your application in production.",
    icon: RefreshCw,
    features: [
      "Scheduled verification runs",
      "Detect regressions automatically",
      "Monitor wallet & transaction flows",
      "Alerts when flows break",
    ],
  },
  {
    title: "Launch Guard",
    desc: "Protect critical launches and high-traffic events.",
    icon: Shield,
    features: [
      "Pre-launch verification scans",
      "Monitor mint and token launches",
      "Stress-test critical flows",
      "Detect launch-day failures",
    ],
  },
] as const;

/**
 * Pricing-tier style section — communicates QA capability levels
 * without actual pricing. Four vertical cards in a responsive grid.
 */
export const HowItWorks: React.FC = () => (
  <section id="how-it-works" className="py-14 lg:py-24">
    <div className="mx-auto max-w-7xl px-4 sm:px-6 md:px-8">
      {/* Section header */}
      <div className="mb-10 max-w-2xl lg:mb-12">
        <h2
          className="site-display-font mb-4 text-[clamp(1.65rem,2.25vw,2.75rem)] leading-[1.12] font-semibold
            tracking-[-0.01em] text-white"
        >
          Choose how Qualty verifies your product
        </h2>
        <p className="site-body-font text-[15px] leading-relaxed text-white/62 md:text-base">
          Different teams require different levels of automated verification. Qualty will offer multiple QA modes
          depending on your workflow and pricing.
        </p>
      </div>

      {/* Tier cards — 1 col mobile, 2 col tablet, 4 col desktop */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {TIERS.map((tier, i) => (
          <div
            key={i}
            className="group flex flex-col rounded-xl border border-white/12 bg-[#111111]/55 p-6 transition-colors
              hover:border-white/20 hover:bg-[#111111]/35"
          >
            {/* Icon */}
            <div
              className="mb-5 flex h-10 w-10 items-center justify-center rounded-lg border border-white/12
                bg-[#111111]/55 transition-colors group-hover:bg-white/8"
            >
              <tier.icon className="h-[18px] w-[18px] text-white/50" />
            </div>

            {/* Title */}
            <h3 className="site-header-font mb-2 text-lg leading-snug font-semibold text-white">{tier.title}</h3>

            {/* Description */}
            <p className="site-body-font mb-6 text-sm leading-relaxed text-white/55">{tier.desc}</p>

            {/* Feature list */}
            <ul className="site-body-font mb-6 flex-1 space-y-3">
              {tier.features.map((feature, j) => (
                <li key={j} className="flex items-start gap-2.5 text-sm leading-snug text-white/65">
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-white/35" />
                  <span>{feature}</span>
                </li>
              ))}
            </ul>

            {/* Launch availability label */}
            <div className="border-t border-white/8 pt-4">
              <span className="font-mono text-[10px] tracking-[0.15em] text-white/35 uppercase">
                Available when QA launches
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  </section>
);
