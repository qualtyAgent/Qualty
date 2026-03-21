import { ArrowRight, CircleAlert } from "lucide-react";

import { DOC_NAV } from "../constants";
import { DocsPageContent } from "../types";

interface DocsContentAreaProps {
  /** The page content object to render. */
  page: DocsPageContent;
  /** Callback to navigate to a different doc page by slug. */
  onNavigate: (slug: string) => void;
}

/** Returns the parent section name (e.g. "USING QUALTY") displayed above the page title as breadcrumb context. */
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
      <p>
        Qualty is a browser-native verification and Quality Assurance (QA) agent for utility products on the blockchain.
      </p>

      <p>
        Qualty extracts public claims and converts them into testable objectives, runs live functional checks across
        real product surfaces, and returns evidence-backed reports showing what works and what fails.
      </p>

      <p>
        For users and traders, Qualty offers fast and safe verification of product utility, where an
        empirically-generated QA score can assist your trading strategy and remove risks associated with manual
        research.
      </p>

      <p>
        For developers, Qualty provides production-grade QA: continuously validating critical flows, getting clear,
        reproducible evidence in the case of system outages and minimizing time-to-detection.
      </p>

      <p>Explore our full Documentation to find out more about how Qualty works</p>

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
        field, and the scan begins automatically.
      </p>

      <div
        className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/8 px-4 py-3 text-[14px]
          text-white/86 md:text-[15px]"
      >
        <CircleAlert size={16} className="shrink-0 text-white/55" />
        <p>
          While in beta, Qualty only supports <span className="font-semibold text-white">Solana tokens.</span>
        </p>
      </div>

      <p>Qualty then carries out two main tasks in the background:</p>

      <ol className="list-decimal space-y-2 pl-6 marker:text-white/65">
        <li>
          It scans public Social Media profiles and turns marketing claims about product utility into testable claims.
        </li>
        <li>
          It deploys the Qualty browser agent to interact with the project&apos;s website and empirically test whether
          expectations set by marketing claims are met in production.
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
        Every verification run returns a structured <span className="font-semibold text-white">report</span>, optimized
        for legibility and ease of auditing.
      </p>

      <p>
        Together with an overall <span className="font-semibold text-white">QA score</span>, Qualty produces a list of
        claim-by-claim outcomes with gathered evidence, so you can see exactly what was checked and why each conclusion
        was reached.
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
          <span className="font-semibold text-white">Larp (Disproven)</span> - The claim was found to be false during
          live testing, or observed behavior clearly contradicted what was marketed for the public.
        </p>
        <p>
          <span className="font-semibold text-white">Untestable</span> - The claim could not be fairly tested due to
          missing prerequisites (gated access or restricted flows, for example).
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
          <span className="font-semibold text-white">(Larp/Disproven)</span>.
        </li>
      </ul>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">
        What the Evidence Means
      </h2>

      <p>
        For each claim, evidence explains the context of the final verdict. Depending on the claim type, this can
        include:
      </p>

      <ul className="list-disc space-y-2 pl-6 marker:text-white/65">
        <li>Visible feature behavior on the live UI</li>
        <li>Output/state changes produced by interactions</li>
        <li>Endpoint behavior and response patterns</li>
        <li>Explicit blockers that prevented full verification</li>
      </ul>

      <p>
        The final report is therefore an actionable list for both traders and developers, which can be manually verified
        and improved upon.
      </p>
    </div>
  );
};

const AccuracyContent: React.FC = () => {
  return (
    <div className="mt-8 space-y-7 text-[15px] leading-[1.72] text-white/84">
      <p>Qualty stores completed verification reports in our database.</p>

      <p>
        If a token has already been verified, Qualty fetches the latest stored report and presents it instantly so that
        a new run is not required for the same CA every time.
      </p>

      <p>
        If you believe the report is outdated, using the{" "}
        <span className="font-semibold text-white">Force Reverify</span> feature will trigger a fresh verification pass
        for the project and produce an updated report.
      </p>

      <div className="h-px w-full bg-white/14" />

      <p>
        If you disagree with extracted claims or final outcomes, you&apos;ll be able to use the{" "}
        <span className="font-semibold text-white">Report</span> button.
      </p>

      <p>This is for:</p>

      <ul className="list-disc space-y-2 pl-6 marker:text-white/65">
        <li>project developers who see incorrect interpretation,</li>
        <li>active users who believe a result is wrong,</li>
      </ul>

      <p>
        Reported items are reviewed by the Qualty team and fed back to strengthen claim interpretation, verdict quality,
        and overall agent performance over time.
      </p>
    </div>
  );
};

const ClaimsExtractionContent: React.FC = () => {
  return (
    <div className="mt-8 space-y-7 text-[15px] leading-[1.72] text-white/84">
      <p>
        Qualty first identifies the project&apos;s public X account, collects profile and tweet data, and builds a clean
        dataset for analysis. Tweets are fetched in parallel with fallback paths to improve reliability. The data then
        goes through consistent preprocessing, including stable ordering, removal of empty posts, and deduplication of
        repeated text to reduce noise and ensure consistent results between runs.
      </p>

      <div className="h-px w-full bg-white/14" />

      <p>
        This dataset is sent to a dedicated claim extraction agent with strict output rules. The agent extracts only
        actionable utility claims and defines clear pass conditions for verification. The process enforces several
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
        It uses a live browser session to test whether a project&apos;s claimed utility matches the available
        functionality.
      </p>

      <div
        className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/8 px-4 py-4 text-[14px]
          text-white/86 md:text-[15px]"
      >
        <CircleAlert size={16} className="mt-0.5 shrink-0 text-white/55" />
        <p>
          Unlike other &quot;token analyzers&quot; reading metadata and running sentiment, Qualty visits the website,
          clicks the buttons, hits the APIs, and tells you if the platform actually works.
        </p>
      </div>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">How it functions:</h2>

      <ul className="list-disc space-y-2 pl-6 marker:text-white/65">
        <li>
          <span className="font-semibold text-white">Starts in an isolated session</span>
          <br />
          Each verification run is sandboxed so tests don&apos;t leak state between projects.
        </li>
        <li>
          <span className="font-semibold text-white">Runs a fast preflight check</span>
          <br />
          It maps the main project surface area first, detects common blockers (gates, broken routes, popups), and
          identifies where each claim should be tested.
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
        Importantly, Qualty empirically tests the project and delivers{" "}
        <span className="font-semibold text-white">execution-based verification</span>.
      </p>

      <p>
        Utility is validated through live interaction and an observable system response, which is why the final output
        is an evidence-backed report, not a narrative rating.
      </p>
    </div>
  );
};

const FeaturesContent: React.FC = () => {
  return (
    <div className="mt-8 space-y-7 text-[15px] leading-[1.72] text-white/84">
      <p>
        Qualty&apos;s MO is more than that of a simple web crawler. It combines browser automation with wallet-aware and
        on-chain verification workflows to test whether features are actually functional.
      </p>

      <p>Below are the capabilities available for Beta users.</p>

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
        By accessing on-chain information, Qualty ensures that utility claims promising interactions with the blockchain
        are truly interacting with it. This detects false-positives - projects where the UI confirms an interaction with
        the blockchain as complete while no real interaction has occurred.
      </p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Terminal Access</h2>

      <p>
        Qualty includes controlled terminal execution as part of its verification runtime, allowing it to test utility
        that depends on command-line interaction — such as CLI tools, install/setup scripts, developer workflows, bots,
        and infrastructure integrations. Instead of only confirming that a page describes a tool, Qualty can verify that
        the tool runs, produces expected outputs, and behaves consistently with the project&apos;s public claims and
        documentation. This expands verification from &ldquo;the interface exists&rdquo; to &ldquo;the utility works in
        the way users are expected to use it.&rdquo;
      </p>

      <p>
        To keep this safe and trustworthy, terminal execution is performed in a restricted, monitored, and auditable
        environment. Runs are bounded, logged, and treated as evidence-generating checks rather than open-ended
        automation, so results remain reproducible and traceable within the final receipt. For users, this means deeper
        proof on technically complex projects; for builders, it means developer-facing functionality can be validated in
        the same evidence-backed framework as browser features, rather than being left untested or judged only by
        screenshots and marketing copy.
      </p>
    </div>
  );
};

const QualtyBetaContent: React.FC = () => {
  const qualtyTag = <span className="font-semibold text-white">$QUALTY</span>;

  return (
    <div className="mt-8 space-y-7 text-[15px] leading-[1.72] text-white/84">
      <p>
        During beta, our focus is maximizing scans, storing receipts, and improving the platform&apos;s verification
        pathways. Each verification run produces structured execution data that is used to fine-tune Qualty&apos;s
        agents, improve verification accuracy, and strengthen automated decision-making.
      </p>

      <p>Beta is focused on:</p>

      <ul className="list-disc space-y-2 pl-6 marker:text-white/65">
        <li>maximizing verification volume to improve reliability</li>
        <li>collecting and indexing verification receipts</li>
        <li>fine-tuning verification pathways using real execution data</li>
      </ul>

      <div className="h-px w-full bg-white/14" />

      <p>
        As Qualty moves out of beta, access will become authenticated and scan usage will be limited by account type.
        Users will receive a baseline scan allowance, while {qualtyTag}
        holders unlock higher scan limits through tiered access, along with early access to new products and platform
        features.
      </p>

      <p>Token holders benefit from a more premium platform experience, including:</p>

      <ul className="list-disc space-y-2 pl-6 marker:text-white/65">
        <li>higher scan limits</li>
        <li>shorter queue times</li>
        <li>priority access to new capabilities</li>
      </ul>

      <p>
        As the verification model matures, Qualty will expand toward paid, authenticated access for teams, enabling
        scalable growth. Projects will be able to run continuous verification on their own applications to detect broken
        features and regressions early, positioning Qualty as automated QA infrastructure for fast-shipping web3 teams.
      </p>
    </div>
  );
};

const QualtyTokenContent: React.FC = () => {
  return (
    <div className="mt-8 space-y-7 text-[15px] leading-[1.72] text-white/84">
      <div
        className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/8 px-4 py-3 text-[14px]
          text-white/86 md:text-[15px]"
      >
        <CircleAlert size={16} className="shrink-0 text-white/55" />
        <p>
          Token CA: <span className="font-semibold text-white">7akWM6p1RjNELPkRyypr1wzGrrinqsbqdfNP2Zytpump</span>
        </p>
      </div>

      <p>
        Funds collected through <span className="font-semibold text-white">$QUALTY</span> token-based flows supports
        platform usage as Qualty scales.
      </p>

      <p>
        On average, Qualty funds approximately <span className="font-semibold text-white">$0.50</span> in costs per
        verification, covering AI processing, data providers, and supporting services required to analyze projects and
        generate verification receipts.
      </p>

      <div className="h-px w-full bg-white/14" />

      <p>
        Another portion of the funds is allocated to the system wallet. When verification requires transactions, swaps,
        or other funded wallet interactions to validate a feature, a temporary wallet is created and funded from it for
        that specific run. After the run completes, unused funds are returned to the master wallet and the temporary
        wallet is closed. This keeps verification funding isolated per run while maintaining a clean, auditable
        operational flow.
      </p>
    </div>
  );
};

const QualtyMonitorContent: React.FC = () => {
  return (
    <div className="mt-8 space-y-7 text-[15px] leading-[1.72] text-white/84">
      <p>
        Qualty Monitor is a <span className="font-semibold text-white">real-time token feed</span> that watches every
        new pump.fun launch and automatically flags tokens that show signs of being real utility projects.
      </p>

      <p>
        Instead of waiting for users to paste a contract address, Monitor runs continuously in the background, filtering
        thousands of launches per hour down to the few that are worth investigating.
      </p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">How It Works</h2>

      <div className="space-y-3">
        <p>Monitor connects to the pump.fun launch feed and runs every token through a filter pipeline:</p>
        <ol className="list-decimal space-y-2 pl-6 marker:text-white/65">
          <li>
            <span className="font-semibold text-white">Metadata fetch</span> — Token metadata is pulled from IPFS
            immediately after launch.
          </li>
          <li>
            <span className="font-semibold text-white">Utility filter</span> — Only tokens with both a Twitter/X account
            and a custom project website pass through. Social links, aggregators, free builders, and known blocked
            domains are rejected.
          </li>
          <li>
            <span className="font-semibold text-white">Trade monitoring</span> — Tokens that pass the filter are
            subscribed to live trade data. Market cap is tracked in real time.
          </li>
          <li>
            <span className="font-semibold text-white">Auto-verification</span> — When a token&apos;s market cap crosses
            45% of the pump.fun migration threshold, the full verification pipeline runs automatically (claim extraction
            + browser agent).
          </li>
        </ol>
      </div>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Token Lifecycle</h2>

      <p>Every token in the Monitor feed has a status that reflects where it is in the pipeline:</p>

      <div className="space-y-4">
        <p>
          <span className="font-semibold text-white">Monitoring</span> — The token passed the utility filter and is
          being watched for trade activity. Market cap updates in real time.
        </p>
        <p>
          <span className="font-semibold text-white">In Queue</span> — The token crossed the market cap threshold and is
          queued for full verification.
        </p>
        <p>
          <span className="font-semibold text-white">Verifying</span> — The browser agent is actively testing the
          token&apos;s claims against its website.
        </p>
        <p>
          <span className="font-semibold text-white">Complete</span> — Verification finished. Results are available on
          the token&apos;s dashboard page.
        </p>
        <p>
          <span className="font-semibold text-white">No Claims</span> — The token reached the threshold but no testable
          claims could be extracted from its Twitter account (e.g. community-only accounts or empty profiles).
        </p>
      </div>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Stale Tokens</h2>

      <p>
        Tokens with <span className="font-semibold text-white">no trades for 10 minutes</span> are automatically removed
        from the feed. This keeps the table focused on active tokens and prevents clutter from dead launches. Tokens
        that have already reached the verification threshold are never removed.
      </p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Stats Dashboard</h2>

      <div className="space-y-3">
        <p>The Monitor page includes live stats that update in real time:</p>
        <ul className="list-disc space-y-2 pl-6 marker:text-white/65">
          <li>
            <span className="font-semibold text-white">Tokens Launched</span> — Total pump.fun launches observed
          </li>
          <li>
            <span className="font-semibold text-white">Utility Detected</span> — Tokens that passed the utility filter
          </li>
          <li>
            <span className="font-semibold text-white">Dropped</span> — Tokens removed due to inactivity
          </li>
          <li>
            <span className="font-semibold text-white">Utility Rate</span> — Percentage of launches that qualify as
            utility
          </li>
          <li>
            <span className="font-semibold text-white">Verified</span> — Tokens that crossed the threshold and entered
            verification
          </li>
        </ul>
        <p>
          Stats can be toggled between <span className="font-semibold text-white">Today</span> and{" "}
          <span className="font-semibold text-white">All Time</span> views. Daily snapshots are stored for historical
          analysis.
        </p>
      </div>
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
  features: FeaturesContent,
  "qualty-beta": QualtyBetaContent,
  "qualty-token": QualtyTokenContent,
  "qualty-monitor": QualtyMonitorContent,
  "qualty-suite": QualtySuiteContent,
  "quality-assurance": QualityAssuranceContent,
};

/** Main content area — renders the section label, page title, and the matching content component. */
export const DocsContentArea: React.FC<DocsContentAreaProps> = ({ page, onNavigate }) => {
  const sectionLabel = getSectionLabel(page.id);
  const PageContent = DOC_CONTENT_COMPONENTS[page.id];

  return (
    <div className="min-h-[calc(100vh-6rem)] px-4 pt-8 pb-10 sm:px-6 md:px-8 xl:px-12">
      <article className="mx-auto w-full max-w-195">
        <div className="mb-3">
          <p className="text-brand text-[12px] font-semibold tracking-[0.12em] uppercase">{sectionLabel}</p>
        </div>

        <h1 className="site-display-font text-[clamp(1.9rem,8vw,2.625rem)] leading-[1.1] font-semibold text-white">
          {page.title}
        </h1>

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
