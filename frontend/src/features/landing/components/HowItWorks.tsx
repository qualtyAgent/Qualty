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
    title: "Autonomous Navigation",
    description:
      "The agent discovers official links from the contract, navigates to project websites, and " +
      "bypasses basic anti-bot protections to read actual content.",
  },
  {
    title: "Contextual Extraction",
    description:
      "It does not just scrape text; it understands the DOM structure to identify roadmaps, team " +
      "sections, and utility claims accurately.",
  },
  {
    title: "Cross-Referencing",
    description:
      "Claims found on Twitter or Telegram are cross-referenced against on-chain reality and the " +
      "project's own documentation.",
  },
];

const TERMINAL_LINES: TerminalLine[] = [
  { text: "> Initializing browser agent...", tone: "accent" },
  { text: "> Navigating to solscan.io/token/7n...", tone: "normal" },
  { text: "> Extracting social links: [Twitter, Website]", tone: "normal" },
  { text: "> Loading project website...", tone: "normal" },
  { text: "- Bypassing CloudFlare...", tone: "muted" },
  { text: "- Parsing DOM structure...", tone: "muted" },
  { text: "> Found claim: \"Deflationary mechanics\"", tone: "normal" },
  { text: "> Cross-referencing with contract code...", tone: "normal" },
  { text: "> WARNING: Mint function exposed.", tone: "danger" },
  { text: "> Generating final report_", tone: "accent" },
];

const LINE_TONE_CLASS: Record<LogTone, string> = {
  normal: "text-white/75",
  muted: "text-white/38",
  accent: "text-brand/90",
  danger: "text-red-400",
};

const SECTION_CLASS = "mx-auto w-full max-w-[1160px] px-6 pt-16 pb-20 md:px-8 md:pt-20 lg:px-12 lg:pt-24 lg:pb-24";

const HEADING_CLASS = [
  "coming-soon-display-font text-[clamp(1.65rem,2.25vw,2.75rem)] leading-[1.08]",
  "tracking-[0.15em] text-white uppercase",
].join(" ");

const SUBHEADING_CLASS =
  "site-body-font mt-6 max-w-[760px] text-[clamp(1rem,0.98vw,1.24rem)] leading-[1.55] font-medium text-white/62";

const FEATURE_TITLE_CLASS =
  "site-header-font text-[clamp(1rem,1.05vw,1.3rem)] leading-[1.25] font-semibold tracking-[-0.005em] text-white";

const FEATURE_BODY_CLASS =
  "site-body-font mt-1.5 max-w-[590px] text-[clamp(0.86rem,0.8vw,1rem)] leading-[1.5] text-white/54";

const TERMINAL_LINE_CLASS = "font-mono text-[clamp(0.78rem,0.78vw,0.95rem)] leading-[1.55]";

/** "How It Works" landing section with capability highlights + terminal runtime preview. */
export const HowItWorks: React.FC = () => {
  return (
    <section className={SECTION_CLASS}>
      <div className="max-w-[900px]">
        <h2 className={HEADING_CLASS}>How the Agent Works</h2>
        <h3 className={SUBHEADING_CLASS}>
          Unlike static scanners, our AI operates a headless browser to interact with the web exactly like a human
          researcher would, but at machine speed.
        </h3>
      </div>

      <div
        className="mt-10 grid items-start gap-8 lg:mt-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.93fr)]
          lg:items-center lg:gap-10"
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
          <div className="overflow-hidden rounded-[22px] border border-white/12 bg-black/70">
            <div className="flex items-center gap-2 border-b border-white/12 px-4 py-3 md:px-5 md:py-3.5">
              <span className="h-3 w-3 rounded-full bg-white/24" />
              <span className="h-3 w-3 rounded-full bg-white/18" />
              <span className="h-3 w-3 rounded-full bg-white/15" />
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
