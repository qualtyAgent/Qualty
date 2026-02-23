import { ArrowRight, CircleAlert } from "lucide-react";

import { DOC_NAV } from "../constants";
import { DocsPageContent } from "../types";

interface DocsContentAreaProps {
  /** The page content object to render. */
  page: DocsPageContent;
  /** Callback to navigate to a different doc page by slug. */
  onNavigate: (slug: string) => void;
}

/** Walks {@link DOC_NAV} to find the section header that owns the given page slug. */
const getSectionLabel = (slug: string): string => {
  let activeHeader = "";

  for (const item of DOC_NAV) {
    if (item.isHeader) {
      activeHeader = item.title;
    }
    if (!item.isHeader && item.slug === slug) {
      return activeHeader;
    }
  }

  return "";
};

/** Quick-nav buttons shown on the "What is Qualty" intro page — one per major section. */
const WHAT_IS_QUALTY_JUMPS = [
  { label: "Using Qualty", title: "Verification", slug: "verification" },
  { label: "How It Works", title: "Claims Extraction", slug: "claims-extraction" },
  { label: "Roadmap", title: "Qualty Monitor", slug: "qualty-monitor" },
];

/** Props for a section jump button on the intro page. */
interface DocsJumpButtonProps {
  /** Small uppercase label above the title (e.g. "Using Qualty"). */
  label: string;
  /** Page title shown as the main button text. */
  title: string;
  onClick: () => void;
}

/** Clickable card that navigates to a documentation section. */
const DocsJumpButton: React.FC<DocsJumpButtonProps> = ({ label, title, onClick }) => {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex w-full cursor-pointer items-center justify-between rounded-lg border border-white/12
        bg-white/5 px-3 py-2 text-left transition-colors hover:border-purple-400/45 hover:bg-purple-500/10
        focus-visible:ring-2 focus-visible:ring-purple-300/60 focus-visible:outline-none"
    >
      <span className="min-w-0">
        <span className="site-subheader-font block text-[8px] tracking-[0.12em] text-white/55 uppercase">{label}</span>
        <span className="site-body-font block text-[14px] leading-[1.3] font-medium text-white/92">{title}</span>
      </span>
      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-white/55 transition-colors group-hover:text-purple-200" />
    </button>
  );
};

interface WhatIsQualtyContentProps {
  onNavigate: (slug: string) => void;
}

const WhatIsQualtyContent: React.FC<WhatIsQualtyContentProps> = ({ onNavigate }) => {
  return (
    <div className="mt-8 space-y-7 text-[15px] leading-[1.72] text-white/84">
      <p>Qualty is the browser-native verification and QA agent for crypto utility products.</p>

      <p>
        Qualty converts public claims into testable objectives, runs live functional checks across real product
        surfaces, and returns evidence-backed reports showing what works and what fails.
      </p>

      <p>
        For users and traders, this means fast verification instead of taking a gamble, with risky wallet and flow
        interactions tested for you.
      </p>

      <p>
        For developer teams, it means production-grade QA: continuously validating critical flows, catching regressions
        earlier, and getting clear, reproducible evidence when something breaks.
      </p>

      <p>Explore our full Documentation to learn more about how Qualty works</p>

      <div className="grid gap-3 pt-1 md:grid-cols-3">
        {WHAT_IS_QUALTY_JUMPS.map((jump) => (
          <DocsJumpButton key={jump.slug} label={jump.label} title={jump.title} onClick={() => onNavigate(jump.slug)} />
        ))}
      </div>
    </div>
  );
};

const VerificationContent: React.FC = () => {
  return (
    <div className="mt-8 space-y-6 text-[15px] leading-[1.72] text-white/84">
      <p>
        To start a verification, go to the <span className="font-semibold text-white">Dashboard</span> page.
        <br />
        <br />
        Paste the token&apos;s <span className="font-semibold text-white">contract address (CA)</span> into the input
        field, and the scan starts automatically.
      </p>

      <div
        className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/8 px-4 py-3 text-[14px]
          text-white/86 md:text-[15px]"
      >
        <CircleAlert size={16} className="shrink-0 text-white/55" />
        <p>
          During beta, Qualty currently supports <span className="font-semibold text-white">Solana tokens only.</span>
        </p>
      </div>

      <p>Qualty then runs two simple steps in the background:</p>

      <ol className="list-decimal space-y-2 pl-6 marker:text-white/65">
        <li>It reads public Social Media profiles and turns utility statements into testable claims.</li>
        <li>
          It runs the Qualty browser agent against the project&apos;s website to check if those claims actually hold in
          production.
        </li>
      </ol>

      <p>When the run completes, Qualty returns a report with claim-by-claim outcomes and supporting evidence.</p>
    </div>
  );
};

const ResultsContent: React.FC = () => {
  return (
    <div className="mt-8 space-y-7 text-[15px] leading-[1.72] text-white/84">
      <p>
        Every verification run returns a structured <span className="font-semibold text-white">report</span>, built to
        be fast to scan and easy to audit.
        <br />
        Instead of a single score, Qualty gives you claim-by-claim outcomes with evidence, so you can see exactly what
        was checked and why each conclusion was reached.
      </p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Claim Verdicts</h2>

      <p>Each claim is classified into one of the following states:</p>

      <div className="space-y-4">
        <p>
          <span className="font-semibold text-white">Verified</span> - The claim was successfully validated through
          direct observable behavior.
        </p>
        <p>
          <span className="font-semibold text-white">Larp (Disproved)</span> - The claim did not hold up during live
          testing, or observed behavior clearly contradicted the promise.
        </p>
        <p>
          <span className="font-semibold text-white">Untestable</span> - The claim could not be fairly tested due to
          missing prerequisites (for example gated access or restricted flows).
        </p>
        <p>
          <span className="font-semibold text-white">Site Not Functioning</span> - The target website was broken or
          unavailable during verification.
        </p>
      </div>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Drainer Detected</h2>

      <p>
        If Qualty confirms unauthorized wallet outflow during verification, the report shows a{" "}
        <span className="font-semibold text-white">Drainer Detected</span> warning at the top of the results.
      </p>

      <p>When this warning appears:</p>

      <ul className="list-disc space-y-2 pl-6 marker:text-white/65">
        <li>The site is flagged as a confirmed drainer.</li>
        <li>
          Related claims are automatically marked as failed{" "}
          <span className="font-semibold text-white">(Larp/Disproved)</span> because wallet-draining behavior is
          definitive negative proof.
        </li>
      </ul>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">
        What the Evidence Means
      </h2>

      <p>For each claim, evidence explains the verdict context. Depending on the claim type, this can include:</p>

      <ul className="list-disc space-y-2 pl-6 marker:text-white/65">
        <li>Visible feature behavior on the live UI</li>
        <li>Output/state changes produced by interactions</li>
        <li>Endpoint behavior and response patterns</li>
        <li>Explicit blockers that prevented full verification</li>
      </ul>

      <p>
        This makes the report actionable for both traders and builders: you do not just see a label, you see the
        reasoning behind it.
      </p>
    </div>
  );
};

const AccuracyContent: React.FC = () => {
  return (
    <div className="mt-8 space-y-7 text-[15px] leading-[1.72] text-white/84">
      <p>Qualty stores completed verification reports in our database.</p>

      <p>
        If a token has already been verified, we fetch the latest stored report and show it instantly, so you don&apos;t
        have to wait for a full new run every time.
      </p>

      <p>
        If you believe the report is outdated, you can use{" "}
        <span className="font-semibold text-white">Force Reverify</span> to trigger a fresh verification pass against
        the project and get an updated report.
      </p>

      <div className="h-px w-full bg-white/14" />

      <p>
        If you disagree with extracted claims or final outcomes, you&apos;ll be able to use a{" "}
        <span className="font-semibold text-white">Report</span> button.
      </p>

      <p>This is for:</p>

      <ul className="list-disc space-y-2 pl-6 marker:text-white/65">
        <li>project developers who see incorrect interpretation,</li>
        <li>active users who believe a result is wrong,</li>
        <li>teams that want a second-pass review.</li>
      </ul>

      <p>
        Reported items are reviewed by the Qualty team and fed back into our learnings loop to strengthen claim
        interpretation, verdict quality, and overall agent performance over time.
      </p>
    </div>
  );
};

const ClaimsExtractionContent: React.FC = () => {
  return (
    <div className="mt-8 space-y-7 text-[15px] leading-[1.72] text-white/84">
      <p>Claims extraction is a structured LLM pipeline, not keyword scraping.</p>

      <p>
        Qualty first identifies the project’s public X account, collects profile and tweet data, and builds a clean
        dataset for analysis. Tweets are fetched in parallel with fallback paths to improve reliability. The data then
        goes through consistent preprocessing, including stable ordering, removal of empty posts, and deduplication of
        repeated text to reduce noise and ensure consistent results between runs.
      </p>

      <div className="h-px w-full bg-white/14" />

      <p>
        This dataset is sent to a dedicated claim-extraction agent with strict output rules. The agent extracts only
        live utility claims and defines clear pass conditions for verification. The process enforces several
        constraints:
      </p>

      <ul className="list-disc space-y-2 pl-6 marker:text-white/65">
        <li>live-only claims (exclude roadmap/teaser language),</li>
        <li>one claim per independently testable feature,</li>
        <li>outcome-based pass conditions (Pass if ...) tied to observable behavior.</li>
      </ul>

      <div className="h-px w-full bg-white/14" />

      <p>
        All outputs are validated against a required structure (claim and pass condition). Invalid or malformed entries
        are removed, and extraction runs with low-variation settings to keep results consistent. Token usage and costs
        are tracked for each run, and the final set of claims is passed to the browser agent as verification objectives.
      </p>

      <p>
        If no high-confidence live claims are found, Qualty returns an empty claim set instead of continuing with
        low-quality verification.
      </p>
    </div>
  );
};

const BrowserAgentContent: React.FC = () => {
  return (
    <div className="mt-8 space-y-7 text-[15px] leading-[1.72] text-white/84">
      <p>The Browser Agent is Qualty&apos;s core execution engine.</p>

      <p>
        It uses a real browser session to test whether a project&apos;s claimed utility actually works in live
        conditions.
      </p>

      <div
        className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/8 px-4 py-4 text-[14px]
          text-white/86 md:text-[15px]"
      >
        <CircleAlert size={16} className="mt-0.5 shrink-0 text-white/55" />
        <p>
          Every other &quot;token analyzer&quot; reads metadata and runs sentiment. Qualty visits the website, clicks
          the buttons, hits the APIs, and tells you if the thing actually works.
        </p>
      </div>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">
        What it does in practice:
      </h2>

      <ul className="list-disc space-y-2 pl-6 marker:text-white/65">
        <li>
          <span className="font-semibold text-white">Starts in an isolated session</span>
          <br />
          Each verification run is sandboxed so tests don&apos;t leak state between projects.
        </li>
        <li>
          <span className="font-semibold text-white">Runs a fast preflight check</span>
          <br />
          It maps the main surface area first, detects common blockers (gates, broken routes, popups), and identifies
          where each claim should be tested.
        </li>
        <li>
          <span className="font-semibold text-white">Executes claim-by-claim investigation</span>
          <br />
          For every claim, the agent follows a reasoning loop: observe page state, choose the next best action, execute
          it, and evaluate the response.
        </li>
        <li>
          <span className="font-semibold text-white">Collects evidence continuously</span>
          <br />
          It records meaningful proof from UI behavior and response signals, then ties that evidence directly to each
          claim.
        </li>
        <li>
          <span className="font-semibold text-white">Applies skeptical judgment rules</span>
          <br />A claim is only marked verified when direct observable outcomes match its pass condition.
          <br />
          If proof is weak or blocked, results stay conservative (untestable / inconclusive / negative).
        </li>
        <li>
          <span className="font-semibold text-white">Uses bounded runtime controls</span>
          <br />
          Runs are time- and budget-limited for stability, so the system stays predictable under load while still
          surfacing transparent constraints.
        </li>
        <li>
          <span className="font-semibold text-white">Surfaces critical safety outcomes</span>
          <br />
          High-severity events (like confirmed drainer behavior) are elevated immediately and prioritized over normal
          claim summaries.
        </li>
      </ul>

      <div className="h-px w-full bg-white/14" />

      <p>
        The key point is that this is <span className="font-semibold text-white">execution-based verification</span>,
        not content scoring.
        <br />
        Qualty validates utility through live interaction and observable system response, which is why the final output
        is an evidence-backed receipt rather than a narrative rating.
      </p>
    </div>
  );
};

const LearningsContent: React.FC = () => {
  return (
    <div className="mt-8 space-y-7 text-[15px] leading-[1.72] text-white/84">
      <p>
        Qualty uses a <span className="font-semibold text-white">multi-modal verification loop</span> where different
        signals cross-check each other instead of relying on one source.
      </p>

      <p>During analysis, the system combines:</p>

      <ul className="list-disc space-y-2 pl-6 marker:text-white/65">
        <li>visual page state (what is actually rendered),</li>
        <li>structural state (DOM/ARIA-level context),</li>
        <li>behavioral signals (navigation, interactions, network/API responses),</li>
        <li>wallet/on-chain outcomes (transaction and balance-level effects).</li>
      </ul>

      <p>
        These modalities &ldquo;help each other&rdquo; by resolving ambiguity.
        <br />
        For example, UI-only success is not treated as proof unless behavior and outcome signals support it.
      </p>

      <p>
        After each run, Qualty stores <span className="font-semibold text-white">structured learnings</span> from
        decisive outcomes (especially clear verified or disproved cases): what obstacle appeared, what strategy worked,
        and what evidence pattern was reliable. On future runs, the agent retrieves relevant patterns to prioritize
        better actions earlier, reduce wasted steps, and lower inconclusive outcomes.
      </p>

      <p>
        This is not blind memorization. Learnings act as guidance, but every new project is still validated live with
        fresh evidence before a verdict is assigned.
      </p>
    </div>
  );
};

const FeaturesContent: React.FC = () => {
  return (
    <div className="mt-8 space-y-7 text-[15px] leading-[1.72] text-white/84">
      <p>
        Qualty&apos;s runtime is more than a web crawler. It combines browser automation with wallet-aware and on-chain
        verification workflows to test whether features actually work.
      </p>

      <p>Below are the capabilities currently available in the MVP.</p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Wallet Connection</h2>

      <p>
        For wallet-gated features, Qualty runs each investigation inside an isolated browser session using a temporary
        investigation wallet.
      </p>

      <p>The agent can:</p>

      <ul className="list-disc space-y-2 pl-6 marker:text-white/65">
        <li>connect wallets and follow sign/approve flows</li>
        <li>capture signature context</li>
        <li>detect mismatch risks (for example, SIWS domain inconsistencies)</li>
      </ul>

      <p>
        Qualty records balance snapshots before and after interactions. If unauthorized outflows are detected, the run
        is flagged as a critical safety event.
      </p>

      <p>
        When verification requires it, Qualty can also execute real transactions - including swaps or token acquisition
        - to access token-gated functionality.
      </p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">
        On-Chain Data Verification
      </h2>

      <p>Qualty validates UI behavior against live blockchain data using RPC reads.</p>

      <p>It checks:</p>

      <ul className="list-disc space-y-2 pl-6 marker:text-white/65">
        <li>transaction status</li>
        <li>balance and token changes</li>
        <li>post-action state updates</li>
      </ul>

      <p>
        This confirms that actions produced real on-chain effects, preventing false positives where a UI shows success
        but nothing actually happens on-chain.
      </p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Terminal Access</h2>

      <p>Qualty will include controlled terminal execution for deeper diagnostics and reproducible checks.</p>

      <p>
        Terminal access is used to verify utilities that require running commands - for example CLI tools, install
        scripts, or developer workflows that cannot be validated through the browser alone.
      </p>

      <p>Execution remains restricted, monitored, and auditable to ensure safe verification.</p>
    </div>
  );
};

const QualtyMonitorContent: React.FC = () => {
  return (
    <div className="mt-8 space-y-7 text-[15px] leading-[1.72] text-white/84">
      <p>The next major step is Qualty Monitor, a continuous verification feed for newly launched utility tokens.</p>

      <div className="space-y-3">
        <p>
          Monitor shifts Qualty from purely on-demand scans to a{" "}
          <span className="font-semibold text-white">scan-ahead</span> model:
        </p>
        <ul className="list-disc space-y-2 pl-6 marker:text-white/65">
          <li>New projects are processed instantly after mint</li>
          <li>Reports are stored in our database</li>
          <li>Reports are pulled instantly when a user tries to verify a token</li>
        </ul>
      </div>

      <p>This is what gives users a real edge.</p>

      <div className="h-px w-full bg-white/14" />

      <div className="space-y-3">
        <p>Monitor also helps improve capability over time:</p>
        <ul className="list-disc space-y-2 pl-6 marker:text-white/65">
          <li>Every new project feeds learnings into our Agent</li>
          <li>Future scans run more efficiently with fewer steps wasted</li>
          <li>Inconclusive outcomes decrease as the system sees more production patterns</li>
        </ul>
      </div>

      <p>
        Monitor also focuses on keeping data up to date over time. Project claims are re-checked regularly, and records
        are updated as product behavior changes. This ensures reports stay current and prevents a &ldquo;verified&rdquo;
        status from becoming outdated.
      </p>
    </div>
  );
};

const QualtySuiteContent: React.FC = () => {
  return (
    <div className="mt-8 space-y-7 text-[15px] leading-[1.72] text-white/84">
      <p>
        Alongside Monitor, we are introducing the <span className="font-semibold text-white">Qualty Suite</span> -
        selectable verification profiles designed for different goals, depth levels, and budgets.
      </p>

      <p>
        Each profile adjusts how the agent plans and runs a verification. Instead of a single fixed scan, users can
        choose a mode that matches how quickly or deeply they want a project evaluated.
      </p>

      <p>
        <span className="font-semibold text-white">Qualty Sprinter</span> is optimized for fast authenticity checks. It
        focuses on confirming that the website, social accounts, and token identity consistently refer to the same
        project. This profile prioritizes speed and clear signals, making it useful for quick filtering.
      </p>

      <div className="h-px w-full bg-white/14" />

      <p>
        <span className="font-semibold text-white">Qualty Architect</span> focuses on deeper verification. It allocates
        more reasoning time to handle complex workflows, unfamiliar interfaces, and advanced utility claims more
        reliably. This mode is designed for users who want stronger assurance before making decisions.
      </p>

      <p>Additional profiles will be added over time based on user feedback and observed scan patterns.</p>
    </div>
  );
};

const QualityAssuranceContent: React.FC = () => {
  return (
    <div className="mt-8 space-y-7 pb-12 text-[15px] leading-[1.72] text-white/84">
      <p>
        Our long-term goal is <span className="font-semibold text-white">Qualty 2.0</span>, which turns Qualty from
        one-time verification into continuous QA for builders.
      </p>

      <p>
        Instead of generating a single report, Qualty runs checks continuously on a preset schedule chosen by the team.
        Key product workflows are re-tested against the live application, ensuring things keep working over time - not
        just right after a release.
      </p>

      <p>
        This is especially important in Web3, where teams ship quickly and even small issues can quickly lead to user
        complaints or loss of confidence. Continuous monitoring helps catch regressions early, whether caused by new
        updates or existing workflows silently breaking due to dependency changes, infrastructure issues, or unexpected
        edge cases.
      </p>

      <p>
        Each run is compared with previous results to detect what changed, what stopped working, and where the issue
        appeared. If a problem is found, teams are notified instantly with clear evidence, allowing them to fix issues
        before users notice.
      </p>

      <p>
        By repeatedly testing real user flows, Qualty acts as an automated QA layer for production. It helps teams
        detect broken integrations, failed user paths, and hidden issues early while supporting fast iteration.
      </p>

      <p>
        Qualty complements existing CI/CD and testing setups by validating the live product itself - making sure shipped
        features continue to work in real conditions.
      </p>
    </div>
  );
};

/** Maps page slugs to their React content components. */
const DOC_CONTENT_COMPONENTS: Record<string, React.FC> = {
  verification: VerificationContent,
  results: ResultsContent,
  accuracy: AccuracyContent,
  "claims-extraction": ClaimsExtractionContent,
  "browser-agent": BrowserAgentContent,
  learnings: LearningsContent,
  features: FeaturesContent,
  "qualty-monitor": QualtyMonitorContent,
  "qualty-suite": QualtySuiteContent,
  "quality-assurance": QualityAssuranceContent,
};

/** Main content area — renders the section label, page title, and the matching content component. */
export const DocsContentArea: React.FC<DocsContentAreaProps> = ({ page, onNavigate }) => {
  const sectionLabel = getSectionLabel(page.id);
  const PageContent = DOC_CONTENT_COMPONENTS[page.id];

  return (
    <div className="min-h-[calc(100vh-6rem)] px-6 pt-8 pb-10 md:px-8 xl:px-12">
      <article className="mx-auto w-full max-w-195">
        <div className="mb-3">
          <p className="text-brand text-[12px] font-semibold tracking-[0.12em] uppercase">{sectionLabel}</p>
        </div>

        <h1 className="landing-space-font text-[42px] leading-[1.1] font-semibold text-white">{page.title}</h1>

        {page.description ? (
          <p className="mt-3 text-[15px] leading-[1.55] font-normal text-white/62">{page.description}</p>
        ) : null}

        {page.id === "what-is-qualty" ? <WhatIsQualtyContent onNavigate={onNavigate} /> : null}
        {page.id !== "what-is-qualty" && PageContent ? <PageContent /> : null}
        {page.id !== "what-is-qualty" && !PageContent ? (
          <div className="mt-8 text-[15px] text-white/48">This page is coming soon.</div>
        ) : null}
      </article>
    </div>
  );
};
