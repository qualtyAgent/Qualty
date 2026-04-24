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
  { label: "How It Works", title: "Browser Agent", slug: "browser-agent" },
  { label: "Vision", title: "Quality Assurance", slug: "quality-assurance" },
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
        It extracts public claims, converts them into testable objectives, runs live functional checks across real
        product surfaces, and returns evidence-backed reports showing what works and what fails.
      </p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Today</h2>

      <p>Qualty is a Solana token verification agent.</p>

      <p>
        When a user submits a contract address, Qualty scans the project&apos;s public X profile and extracts marketing
        claims about product utility. It then runs a browser agent to test the live product.
      </p>

      <p>
        Next, Qualty generates a structured report with supporting evidence. The report includes a verdict for each
        claim, based on direct interaction with the product.
      </p>

      <p>
        In addition, <span className="font-semibold text-white">Qualty Monitor</span> tracks new pump.fun launches in
        real time. It filters tokens for utility signals and automatically starts verification when market cap passes a
        defined threshold. This process runs without manual input.
      </p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Where This Goes</h2>

      <p>
        The browser agent behind larp detection is also the execution engine for a broader product:{" "}
        <span className="font-semibold text-white">automated QA for Web3 teams</span>. It already supports isolated
        browser sessions, wallet connection and transaction flows, on-chain state verification via RPC, and structured
        evidence collection at the claim level.
      </p>

      <p>
        Going forward, teams will be able to run Qualty on a schedule against their own applications. Core product
        workflows get re-tested automatically. Regressions are detected early through run-over-run comparison. Each run
        produces a structured, auditable report that can be diffed against previous results.
      </p>

      <p>
        The core technology already runs in production. The next step is expanding from one-time trader scans to
        recurring, team-configured verification — a change in scheduling and audience, not in the underlying
        infrastructure.
      </p>

      <div className="h-px w-full bg-white/14" />

      <p>Explore the full documentation to learn more about how Qualty works.</p>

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
    <div className="mt-8 space-y-7 text-[15px] leading-[1.72] text-white/84">
      <p>
        To start a verification, go to the <span className="font-semibold text-white">Dashboard</span> page and paste a
        token&apos;s <span className="font-semibold text-white">contract address (CA)</span> into the input field. The
        scan begins automatically.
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

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">What Happens Next</h2>

      <p>
        Once you submit a CA, the scan runs through two stages. You&apos;ll see live progress logs as each stage runs.
      </p>

      <div className="space-y-4">
        <p>
          <span className="font-semibold text-white">Stage 1 — Claims Extraction</span>
          <br />
          Qualty fetches the token&apos;s metadata, finds its linked X account, and extracts marketing claims about
          product utility. Each claim is converted into a testable objective with a clear pass condition.
        </p>
        <p>
          <span className="font-semibold text-white">Stage 2 — Browser Agent Verification</span>
          <br />
          The extracted claims are queued for verification. The browser agent opens the project&apos;s website in an
          isolated session and tests each claim through live interaction — clicking through flows, checking endpoints,
          connecting wallets if needed.
        </p>
      </div>

      <p>
        Stage 1 streams results in real time. When it completes, Stage 2 enters a{" "}
        <span className="font-semibold text-white">queue</span> — you can close the page and come back later. The
        dashboard shows the job&apos;s position and estimated wait time.
      </p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Results</h2>

      <p>
        When verification completes, the dashboard loads a structured report with claim-by-claim outcomes and supporting
        evidence. Each claim shows its verdict, the evidence the agent collected, and a summary of what was tested.
      </p>

      <p>
        If the token has been scanned before, Qualty loads the cached report instantly. You can trigger a fresh run
        using <span className="font-semibold text-white">Force Reverify</span> if you believe the report is outdated.
      </p>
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
        Qualty produces a list of <span className="font-semibold text-white">claim-by-claim outcomes</span> with
        gathered evidence, so you can see exactly what was checked and why each conclusion was reached.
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
          <span className="font-semibold text-white">Broken</span> - The feature exists but is non-functional — the
          agent found the relevant UI or endpoint but it errored, crashed, or failed to complete the expected flow.
        </p>
        <p>
          <span className="font-semibold text-white">Untestable</span> - The claim could not be fairly tested due to
          missing prerequisites (gated access or restricted flows, for example).
        </p>
        <p>
          <span className="font-semibold text-white">Site Not Functioning</span> - The target website was broken or
          unavailable during verification.
        </p>
        <p>
          <span className="font-semibold text-white">Inconclusive</span> - The agent could not gather enough evidence to
          confidently confirm or deny the claim. This typically happens when the investigation was cut short by budget
          or time limits, or when the available signals were ambiguous.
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
        Before the browser agent can verify anything, it needs to know{" "}
        <span className="font-semibold text-white">what to test</span>. Claims extraction is the bridge between
        unstructured social data and structured verification objectives — no human writes test cases.
      </p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Data Collection</h2>

      <p>
        Qualty identifies the project&apos;s public X account, collects profile and tweet data, and builds a clean
        dataset for analysis. Tweets are fetched in parallel with fallback paths to improve reliability.
      </p>

      <p>
        The data goes through consistent preprocessing, including stable ordering, removal of empty posts, and
        deduplication of repeated text to reduce noise and ensure consistent results between runs.
      </p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Claim Extraction Agent</h2>

      <p>
        The preprocessed dataset is sent to a dedicated claim extraction agent with strict output rules. The agent
        extracts only actionable utility claims and defines clear pass conditions for verification.
      </p>

      <p>The process enforces several constraints:</p>

      <ul className="list-disc space-y-2 pl-6 marker:text-white/65">
        <li>live-only claims (exclude roadmap/teaser language),</li>
        <li>one claim per independently testable feature,</li>
        <li>outcome-based pass conditions (Pass if ...) tied to observable behavior.</li>
      </ul>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Output Validation</h2>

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
        Qualty includes controlled terminal execution in its verification runtime. This allows testing for utility that
        depends on command-line usage, including CLI tools, install scripts, setup flows, developer workflows, bots, and
        infrastructure integrations.
      </p>

      <p>
        Qualty verifies that tools run, produce expected output, and match public project claims. This extends
        verification to real usage paths and measurable utility outcomes.
      </p>

      <p>
        Terminal execution runs in a restricted, monitored, and auditable environment. Each run is bounded and logged.
        Every check is evidence-generating, reproducible, and traceable in the final receipt.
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
      <p>Qualty token is used to participate in the pump.fun Build In Public Hackathon.</p>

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

      <p>Monitor connects to the pump.fun launch feed and runs every token through a four-stage filter pipeline.</p>

      <ol className="list-decimal space-y-3 pl-6 marker:text-white/65">
        <li>
          <span className="font-semibold text-white">Metadata fetch</span>
          <br />
          Token metadata is pulled from IPFS immediately after launch.
        </li>
        <li>
          <span className="font-semibold text-white">Utility filter</span>
          <br />
          Only tokens with both a Twitter/X account and a custom project website pass through. Social links,
          aggregators, free builders, and known blocked domains are rejected.
        </li>
        <li>
          <span className="font-semibold text-white">Trade monitoring</span>
          <br />
          Tokens that pass the filter are subscribed to live trade data. Market cap is tracked in real time.
        </li>
        <li>
          <span className="font-semibold text-white">Auto-verification</span>
          <br />
          When a token&apos;s market cap crosses 45% of the pump.fun migration threshold, the full verification pipeline
          runs automatically (claim extraction + browser agent).
        </li>
      </ol>

      <p>
        Tokens with <span className="font-semibold text-white">no trades for 10 minutes</span> are automatically removed
        from the feed. This keeps the table focused on active tokens and prevents clutter from dead launches. Tokens
        that have already reached the verification threshold are never removed.
      </p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Token Lifecycle</h2>

      <p>Every token in the Monitor feed has a status that reflects where it is in the pipeline.</p>

      <div
        className="grid gap-px overflow-hidden rounded-xl border border-white/10 bg-white/10"
        role="list"
        aria-label="Token lifecycle statuses"
      >
        <div className="flex gap-4 bg-[#0e0e0e] px-4 py-3" role="listitem">
          <span className="w-28 shrink-0 font-semibold text-white">Monitoring</span>
          <span className="text-white/68">
            Passed the utility filter and being watched for trade activity. Market cap updates in real time.
          </span>
        </div>
        <div className="flex gap-4 bg-[#0e0e0e] px-4 py-3" role="listitem">
          <span className="w-28 shrink-0 font-semibold text-white">In Queue</span>
          <span className="text-white/68">Crossed the market cap threshold and queued for full verification.</span>
        </div>
        <div className="flex gap-4 bg-[#0e0e0e] px-4 py-3" role="listitem">
          <span className="w-28 shrink-0 font-semibold text-white">Verifying</span>
          <span className="text-white/68">
            The browser agent is actively testing the token&apos;s claims against its website.
          </span>
        </div>
        <div className="flex gap-4 bg-[#0e0e0e] px-4 py-3" role="listitem">
          <span className="w-28 shrink-0 font-semibold text-white">Complete</span>
          <span className="text-white/68">
            Verification finished. Results are available on the token&apos;s dashboard page.
          </span>
        </div>
        <div className="flex gap-4 bg-[#0e0e0e] px-4 py-3" role="listitem">
          <span className="w-28 shrink-0 font-semibold text-white">No Claims</span>
          <span className="text-white/68">
            Reached the threshold but no testable claims could be extracted from its Twitter account.
          </span>
        </div>
      </div>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Stats Dashboard</h2>

      <p>The Monitor page includes live stats that update in real time.</p>

      <div
        className="grid gap-px overflow-hidden rounded-xl border border-white/10 bg-white/10"
        role="list"
        aria-label="Monitor stats"
      >
        <div className="flex gap-4 bg-[#0e0e0e] px-4 py-3" role="listitem">
          <span className="w-34 shrink-0 font-semibold text-white">Tokens Launched</span>
          <span className="text-white/68">Total pump.fun launches observed.</span>
        </div>
        <div className="flex gap-4 bg-[#0e0e0e] px-4 py-3" role="listitem">
          <span className="w-34 shrink-0 font-semibold text-white">Utility Detected</span>
          <span className="text-white/68">Tokens that passed the utility filter.</span>
        </div>
        <div className="flex gap-4 bg-[#0e0e0e] px-4 py-3" role="listitem">
          <span className="w-34 shrink-0 font-semibold text-white">Dropped</span>
          <span className="text-white/68">Tokens removed due to inactivity.</span>
        </div>
        <div className="flex gap-4 bg-[#0e0e0e] px-4 py-3" role="listitem">
          <span className="w-34 shrink-0 font-semibold text-white">Utility Rate</span>
          <span className="text-white/68">Percentage of launches that qualify as utility.</span>
        </div>
        <div className="flex gap-4 bg-[#0e0e0e] px-4 py-3" role="listitem">
          <span className="w-34 shrink-0 font-semibold text-white">Verified</span>
          <span className="text-white/68">Tokens that crossed the threshold and entered verification.</span>
        </div>
      </div>

      <p>
        Stats can be toggled between <span className="font-semibold text-white">Today</span> and{" "}
        <span className="font-semibold text-white">All Time</span> views. Daily snapshots are stored for historical
        analysis.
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
        <span className="font-semibold text-white">Qualty Architect</span> (planned) will focus on deeper verification.
        It will allocate more reasoning time to handle complex workflows, unfamiliar interfaces, and advanced utility
        claims more reliably. This mode is designed for users who want stronger assurance before making decisions.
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

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Same Engine, New Use</h2>

      <p>
        The browser agent already running in production for larp detection is the same engine that powers continuous QA.
        It includes isolated sessions, wallet interaction, on-chain verification, and evidence-backed verdicts. The core
        system is built, deployed, and operating at scale.
      </p>

      <p>
        The next phase expands scheduling and user scope. Instead of one-time scans triggered by traders, development
        teams configure Qualty to re-test their own products on recurring schedules.
      </p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">How It Works</h2>

      <p>
        Instead of generating a single report, Qualty runs checks continuously on a preset schedule chosen by the team.
        Key product workflows are re-tested against the live application, ensuring things keep working over time.
      </p>

      <p>
        Each run is compared with previous results to detect what changed, what stopped working, and where the issue
        appeared. If a problem is found, teams are notified instantly with clear evidence, allowing them to fix issues
        before users notice.
      </p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Why This Matters</h2>

      <p>
        Web3 teams ship quickly and even small issues can lead to user complaints or loss of confidence. Continuous
        monitoring helps catch regressions early, whether caused by new updates or existing workflows silently breaking
        due to dependency changes, infrastructure issues, or unexpected edge cases.
      </p>

      <p>
        By repeatedly testing real user flows, Qualty acts as an automated QA layer for production. It helps teams
        detect broken integrations, failed user paths, and hidden issues early while supporting fast iteration.
      </p>

      <p>
        Qualty complements existing CI/CD and testing setups by validating the live product itself — making sure shipped
        features continue to work in real conditions.
      </p>
    </div>
  );
};

const PrivacyContent: React.FC = () => {
  return (
    <div className="mt-8 space-y-7 pb-12 text-[15px] leading-[1.72] text-white/84">
      <p>
        <span className="font-semibold text-white">Last updated:</span> 24 April 2026.
      </p>

      <p>
        This policy describes what data Qualty collects from users of the website{" "}
        <span className="font-mono">qualty.io</span> and the Qualty browser extension for Chrome, how we use it, and
        what we don&apos;t touch. We wrote it to be readable — if anything here is unclear, email{" "}
        <span className="font-semibold text-white">contact@qualty.io</span>.
      </p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Who We Are</h2>

      <p>
        Qualty is a verification service for Solana tokens. The website runs at{" "}
        <span className="font-mono">qualty.io</span>; the extension runs on the user&apos;s browser and displays scan
        results inline on supported DEXes (pump.fun, DexScreener, Axiom, GMGN, Padre).
      </p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">What We Collect</h2>

      <p>We only collect what&apos;s strictly required to perform a verification and render its results.</p>

      <ul className="list-disc space-y-3 pl-6 marker:text-white/65">
        <li>
          <span className="font-semibold text-white">Solana mint addresses.</span> When you submit a token on{" "}
          <span className="font-mono">qualty.io</span>, or when the extension detects a token page on a supported DEX
          and you hover the Qualty pill, that token&apos;s mint address is sent to our API so we can look up or run a
          scan.
        </li>
        <li>
          <span className="font-semibold text-white">Publicly available data about the submitted token.</span>{" "}
          Independently of your submission, the verification pipeline fetches public data about the token itself — its
          DexScreener / pump.fun metadata, its linked X/Twitter profile and public tweets, and the content of its public
          website. This data is about the <em>project</em>, not about you.
        </li>
        <li>
          <span className="font-semibold text-white">Standard HTTP server logs.</span> Our edge provider (Cloudflare)
          and origin server record request metadata — IP address, user agent, request path, response status, timestamp —
          as part of normal operational logging. These logs are retained for a short period and used only for abuse
          protection, rate-limiting, and debugging.
        </li>
      </ul>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">
        What We Don&apos;t Collect
      </h2>

      <p>To be explicit about the things we never touch:</p>

      <ul className="list-disc space-y-2 pl-6 marker:text-white/65">
        <li>No wallet addresses, private keys, seed phrases, or signed messages from your wallet.</li>
        <li>No account credentials, authentication tokens, or personal identity information.</li>
        <li>
          No browsing history outside the exact token-detail routes the extension is scoped to in its{" "}
          <span className="font-mono">manifest.json</span>: <span className="font-mono">pump.fun/coin/*</span>,{" "}
          <span className="font-mono">dexscreener.com/solana/*</span>,{" "}
          <span className="font-mono">axiom.trade/{"{meme,t,token}"}/*</span>,{" "}
          <span className="font-mono">gmgn.ai/sol/token/*</span>, and{" "}
          <span className="font-mono">trade.padre.gg/trade/*</span>. The content script is <em>injected</em> only on
          those routes - never on those sites&apos; homepages, feeds, profile pages, or other subdomains, and never on
          any other website. If, after landing on a supported token page, you navigate within the same site&apos;s
          single-page app to a non-token route, the script remains resident in that tab but performs no UI work and
          sends no data to our servers until you return to a supported token-detail route.
        </li>
        <li>
          No analytics, fingerprinting, or behavioral tracking in either the website or the extension. The
          extension&apos;s icons and compiled stylesheet are web-accessible only on the exact token-detail routes listed
          above. The extension&apos;s JavaScript chunks are web-accessible across any path of those five supported DEX
          origins (a constraint of the bundler that generates the extension) - so pages on other websites cannot probe
          for the extension via its asset URLs, though any page on the supported DEX origins themselves still can.
        </li>
        <li>No advertising or retargeting pixels. We don&apos;t run ad networks.</li>
        <li>No data about other tabs, other pages, or unrelated sites you visit.</li>
      </ul>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">How We Use It</h2>

      <ul className="list-disc space-y-2 pl-6 marker:text-white/65">
        <li>Mint addresses are used to look up an existing scan or trigger a new one.</li>
        <li>
          Completed scans are stored in our database so the next user who asks about the same token gets an instant
          answer. Scans are associated with the token, not with the user who requested them.
        </li>
        <li>
          HTTP server logs are used for debugging, abuse protection (rate-limiting, blocking scrapers), and basic
          traffic analysis. They are not linked to any user account.
        </li>
      </ul>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Where Data Lives</h2>

      <ul className="list-disc space-y-2 pl-6 marker:text-white/65">
        <li>
          <span className="font-semibold text-white">Our database (PostgreSQL).</span> Verification results (claims,
          verdicts, evidence) are stored indefinitely, associated with the token&apos;s mint address.
        </li>
        <li>
          <span className="font-semibold text-white">Your browser.</span> The extension stores nothing locally — it does
          not request the <span className="font-mono">storage</span> permission, writes no cookies, no
          <span className="font-mono"> chrome.storage</span>, and no local-storage data. Every hover triggers a fresh
          lookup against our API with no client-side persistence.
        </li>
        <li>
          <span className="font-semibold text-white">Edge + origin logs.</span> Standard HTTP access logs at Cloudflare
          (edge) and on our VPS (origin). Retained short-term for operational purposes.
        </li>
      </ul>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Third Parties</h2>

      <p>
        We do not sell, rent, or share collected data with third parties for marketing purposes. The infrastructure
        providers that process data on our behalf are:
      </p>

      <ul className="list-disc space-y-2 pl-6 marker:text-white/65">
        <li>
          <span className="font-semibold text-white">Cloudflare</span> — DNS and CDN. Processes request routing and edge
          logs.
        </li>
        <li>
          <span className="font-semibold text-white">Hostinger</span> — VPS provider hosting the origin server.
        </li>
        <li>
          <span className="font-semibold text-white">Anthropic</span> — provides the Claude models used by the claim
          extraction and browser agent. Requests to Anthropic contain project website text and X/Twitter content (data
          about the token&apos;s project, not about you).
        </li>
        <li>
          <span className="font-semibold text-white">DexScreener, pump.fun, SocialData.tools</span> — public data
          providers for token metadata and X/Twitter content about submitted tokens.
        </li>
      </ul>

      <p>These vendors receive only what&apos;s necessary for their function, under their own privacy policies.</p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">
        Cookies &amp; Local Storage
      </h2>

      <p>
        The Qualty website does not use tracking cookies. The extension requests no{" "}
        <span className="font-mono">storage</span> permission and persists nothing in your browser — no cookies, no
        <span className="font-mono"> chrome.storage</span>, no IndexedDB, no local-storage entries. There is nothing to
        clear.
      </p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Your Rights</h2>

      <p>
        Because we don&apos;t collect personal data tied to user identity, there&apos;s very little data associated with
        any individual user. If you believe we have data that relates to you — for example, an IP address you want us to
        purge from our logs — email <span className="font-semibold text-white">contact@qualty.io</span> and we&apos;ll
        respond within a reasonable timeframe.
      </p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Security</h2>

      <p>
        All traffic between your browser and our services is encrypted with HTTPS (TLS). The extension uses
        Chrome&apos;s Manifest V3 and does not execute remote code — everything it runs ships bundled in the extension
        package and is auditable via the Chrome Web Store. Server-side, access to the database is restricted to the
        application and operator.
      </p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Children</h2>

      <p>Qualty is not directed at users under 13 and we do not knowingly collect data from them.</p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Changes to This Policy</h2>

      <p>
        We&apos;ll update this page if we materially change what we collect or how we use it. The &quot;Last
        updated&quot; date at the top reflects the most recent revision.
      </p>

      <div className="h-px w-full bg-white/14" />

      <h2 className="site-subheader-font text-[26px] leading-[1.2] font-semibold text-white">Contact</h2>

      <p>
        Questions, concerns, or data requests: <span className="font-semibold text-white">contact@qualty.io</span>.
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
  privacy: PrivacyContent,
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
