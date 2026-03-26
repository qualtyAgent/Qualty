interface Capability {
  title: string;
  description: string;
}

type LogTone = "normal" | "muted" | "accent" | "danger";

interface TerminalLine {
  text: string;
  tone: LogTone;
}

const CAPABILITIES: Capability[] = [
  {
    title: "Claims into objectives",
    description:
      "Qualty extracts public claims from the project's X profile, " +
      "then converts them into testable verification objectives.",
  },
  {
    title: "Real product interaction",
    description:
      "The agent navigates the live product, clicks through flows, checks pages " +
      "and endpoints, and gathers evidence from what it actually observes.",
  },
  {
    title: "Evidence Backed Verdicts",
    description:
      "Each claim is marked Verified, Larp, Broken, Untestable, Inconclusive, or Site Not Functioning, " +
      "with a receipt showing what was tested and why the verdict was reached.",
  },
];

const TERMINAL_LINES: TerminalLine[] = [
  { text: "> Initializing browser agent...", tone: "accent" },
  { text: "> Extracting social links: [Twitter, Website]", tone: "normal" },
  { text: '> Found claim: "Staking dashboard"', tone: "normal" },
  { text: "> Loading project website...", tone: "normal" },
  { text: "> Navigating to staking page...", tone: "normal" },
  { text: "- Parsing DOM structure...", tone: "muted" },
  { text: "- Connecting wallet...", tone: "muted" },
  { text: "> Cross-checking backend responses...", tone: "normal" },
  { text: "> WARNING: Stale website, no functionality", tone: "danger" },
  { text: "> Generating final report_", tone: "accent" },
];

const LINE_TONE_CLASS: Record<LogTone, string> = {
  normal: "text-white/75",
  muted: "text-white/38",
  accent: "text-brand/90",
  danger: "text-red-400",
};

const SECTION_CLASS = "mx-auto w-full max-w-7xl px-4 pt-16 pb-20 sm:px-6 md:px-8 md:pt-20 lg:pt-24 lg:pb-24";

const HEADING_CLASS = [
  "site-display-font text-[clamp(1.65rem,2.25vw,2.75rem)] leading-[1.12] font-semibold",
  "tracking-[-0.01em] text-white",
].join(" ");

const SUBHEADING_CLASS =
  "site-body-font mt-6 max-w-[760px] text-[clamp(1rem,0.98vw,1.24rem)] leading-[1.55] font-medium text-white/62";

const FEATURE_TITLE_CLASS =
  "site-header-font text-[clamp(1rem,1.05vw,1.3rem)] leading-[1.25] font-semibold tracking-[-0.005em] text-white";

const FEATURE_BODY_CLASS = "site-body-font mt-1.5 text-[clamp(0.9rem,0.86vw,1rem)] leading-[1.55] text-white/58";

const TERMINAL_LINE_CLASS = "font-mono text-[clamp(0.78rem,0.78vw,0.95rem)] leading-[1.55]";

/** "How It Works" landing section with capability highlights + terminal runtime preview. */
export const HowItWorks: React.FC = () => {
  return (
    <section className={SECTION_CLASS}>
      <div className="max-w-[900px]">
        <h2 className={HEADING_CLASS}>How It Works</h2>
        <h3 className={SUBHEADING_CLASS}>
          Not a scanner. Not a sentiment tool. Qualty verifies utility by interacting with the product like a real user.
        </h3>
      </div>

      <div
        className="mt-10 grid items-start gap-8 lg:mt-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.93fr)] lg:items-center
          lg:gap-10"
      >
        <div className="max-w-[660px]">
          <div className="space-y-6 lg:space-y-7">
            {CAPABILITIES.map((capability) => (
              <div key={capability.title}>
                <h3 className={FEATURE_TITLE_CLASS}>{capability.title}</h3>
                <p className={FEATURE_BODY_CLASS}>{capability.description}</p>
              </div>
            ))}
          </div>
        </div>

        <div>
          <div
            className="overflow-hidden rounded-[16px] border border-white/12 bg-[#111111]/75
              shadow-[0_24px_64px_rgba(0,0,0,0.56)] backdrop-blur-[1px]"
          >
            <div className="flex items-center justify-between border-b border-white/12 px-4 py-3 md:px-5 md:py-3.5">
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 rounded-full bg-white/24" />
                <span className="h-3 w-3 rounded-full bg-white/18" />
                <span className="h-3 w-3 rounded-full bg-white/15" />
              </div>
              <span className="site-body-font text-[10px] tracking-[0.18em] text-white/45 uppercase">Live runtime</span>
            </div>

            <div className="space-y-2 px-4 py-4.5 md:px-5 md:py-6 lg:min-h-[332px]">
              {TERMINAL_LINES.map((line) => (
                <p key={line.text} className={`${TERMINAL_LINE_CLASS} ${LINE_TONE_CLASS[line.tone]}`}>
                  {line.text}
                </p>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
