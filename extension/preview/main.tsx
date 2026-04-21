import "../src/styles/tailwind.css";

import type React from "react";
import { createRoot } from "react-dom/client";

import { InProgressCard } from "../src/content/overlay/InProgressCard";
import { NotVerifiedCard } from "../src/content/overlay/NotVerifiedCard";
import { ScanCard } from "../src/content/overlay/ScanCard";
import type { TokenScanResponse } from "../src/shared/types";

/**
 * Local dev preview for the Qualty overlay card.
 *
 * Renders `ScanCard` and `NotVerifiedCard` with a range of mock payloads
 * (mixed verdicts, long claims, no-twitter / no-claims states, not-verified).
 * Run `npm run preview:card` to start Vite's dev server with HMR — editing
 * any overlay component or Tailwind class auto-reloads in the browser without
 * rebuilding the extension or reloading Chrome.
 */

const buildScan = (overrides: Partial<TokenScanResponse>): TokenScanResponse => ({
  address: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
  name: "Preview token",
  symbol: "PREVIEW",
  image: null,
  twitter: null,
  website: null,
  dexUrl: null,
  fullScanResult: { status: "completed", claims: [] },
  quickScanResult: { status: "completed", caMatch: true, socialsMatch: true, siteUnreachable: false },
  ...overrides,
});

interface Scenario {
  title: string;
  render: () => React.ReactNode;
}

const SCENARIOS: Scenario[] = [
  {
    title: "Mockup: AGENTAI (mixed verdicts, Yes/Yes)",
    render: () => (
      <ScanCard
        data={buildScan({
          symbol: "AGENTAI",
          fullScanResult: {
            status: "completed",
            claims: [
              { claim: "AI powered trading agent platform", status: "verified", evidence: null },
              { claim: "Revenue sharing to token holders", status: "larp", evidence: null },
              { claim: "Token gated dashboard access", status: "verified", evidence: null },
            ],
          },
        })}
      />
    ),
  },
  {
    title: "Long 2-line claims (no overlap)",
    render: () => (
      <ScanCard
        data={buildScan({
          symbol: "QUALTY",
          fullScanResult: {
            status: "completed",
            claims: [
              { claim: "AI agent claim extraction from project bio and tweets", status: "verified", evidence: null },
              { claim: "Autonomous agent website navigation and verification", status: "verified", evidence: null },
              { claim: "Public beta verification platform interface", status: "verified", evidence: null },
            ],
          },
        })}
      />
    ),
  },
  {
    title: "All LARP",
    render: () => (
      <ScanCard
        data={buildScan({
          symbol: "SCAMTOKEN",
          fullScanResult: {
            status: "completed",
            claims: [
              { claim: "Revenue sharing to holders", status: "larp", evidence: null },
              { claim: "Integrated on Jupiter aggregator", status: "larp", evidence: null },
            ],
          },
          quickScanResult: { status: "completed", caMatch: false, socialsMatch: false, siteUnreachable: false },
        })}
      />
    ),
  },
  {
    title: "No Twitter linked",
    render: () => (
      <ScanCard
        data={buildScan({
          symbol: "BARETOKEN",
          fullScanResult: { status: "no_twitter", claims: [] },
          quickScanResult: { status: "completed", caMatch: null, socialsMatch: null, siteUnreachable: null },
        })}
      />
    ),
  },
  {
    title: "No claims found",
    render: () => (
      <ScanCard
        data={buildScan({
          symbol: "MEMECOIN",
          fullScanResult: { status: "no_claims", claims: [] },
          quickScanResult: { status: "completed", caMatch: true, socialsMatch: null, siteUnreachable: false },
        })}
      />
    ),
  },
  {
    title: "Not verified — with symbol",
    render: () => <NotVerifiedCard address="DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" symbol="Qualty" />,
  },
  {
    title: "Not verified — 404, symbol unknown",
    render: () => <NotVerifiedCard address="DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" />,
  },
  {
    title: "In progress — with symbol",
    render: () => <InProgressCard address="DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" symbol="Qualty" />,
  },
];

const App: React.FC = () => (
  <div style={{ padding: 48, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(420px, 1fr))", gap: 48 }}>
    {SCENARIOS.map((s) => (
      <div key={s.title} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <h3 style={{ fontSize: 12, margin: 0, color: "rgba(255,255,255,0.5)", letterSpacing: "0.08em" }}>
          {s.title.toUpperCase()}
        </h3>
        {s.render()}
      </div>
    ))}
  </div>
);

const mount = document.getElementById("preview-root");
if (!mount) throw new Error("#preview-root not found");
createRoot(mount).render(<App />);
