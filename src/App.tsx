// ============================================
// App.tsx — Main page layout and application logic
// ============================================
// This is the root component that renders the entire LarpScan page.
// It handles:
// 1. The visual layout (background, header, hero, form)
// 2. Application state (address input, loading, error, results)
// 3. Making the API call when the user submits a token address
// 4. Conditionally rendering the right UI (loading spinner / error / results)

import React, { useState, useRef, useEffect, type SubmitEvent } from "react";
import { checkToken, CheckResult, testVerify, TestVerifyResult } from "./api/client";
import { TokenCard } from "./components/TokenCard";
import { TwitterClaims } from "./components/TwitterClaims";
import { ClaimVerification } from "./components/ClaimVerification";

const App: React.FC = () => {
  // ============================================
  // State management with React hooks
  // ============================================
  const [address, setAddress] = useState(""); // Input field value
  const [loading, setLoading] = useState(false); // Is the API call in progress?
  const [error, setError] = useState<string | null>(null); // Error message (or null)
  const [result, setResult] = useState<CheckResult | null>(null); // API response (or null)
  const [logs, setLogs] = useState<string[]>([]); // Live progress log lines from SSE

  // Browser agent test mode state
  const [testMode, setTestMode] = useState(false);
  const [testUrl, setTestUrl] = useState("");
  const [testClaims, setTestClaims] = useState("");
  const [testResult, setTestResult] = useState<TestVerifyResult | null>(null);
  const [agentVersion, setAgentVersion] = useState<"v1" | "v2" | "v3" | "both">("v3");

  // Structured claims from the X claims output — when set, the test-verify form
  // uses these objects (with proper verify hints) instead of parsing the textarea.
  // Set by the "Send to Browser Agent" button in TwitterClaims.
  const [structuredClaims, setStructuredClaims] = useState<{ claim: string; verify: string }[] | null>(null);

  // Ref to the log container so we can auto-scroll to the bottom as new logs arrive
  const logEndRef = useRef<HTMLDivElement>(null);

  // Auto-scroll the log container to the bottom when new log lines arrive.
  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs]);

  // ============================================
  // Form submission handler
  // ============================================
  const handleSubmit = async (e: SubmitEvent): Promise<void> => {
    e.preventDefault();

    const trimmed = address.trim();
    if (!trimmed) return;

    // Reset state for a new search
    setError(null);
    setResult(null);
    setLogs([]);
    setLoading(true);

    try {
      const data = await checkToken(trimmed, (message) => {
        setLogs((prev) => [...prev, message]);
      });
      setResult(data);
    } catch (err: any) {
      setError(err.message || "Failed to check token. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  // ============================================
  // Test mode submission handler
  // ============================================
  const handleTestSubmit = async (e: SubmitEvent): Promise<void> => {
    e.preventDefault();

    const trimmedUrl = testUrl.trim();

    // Use structured claims (from "Send to Browser Agent") if available,
    // otherwise parse the textarea into plain strings (manual entry).
    // Structured claims preserve the Sonnet-generated verify hints.
    const claims: (string | { claim: string; verify: string })[] = structuredClaims
      ? structuredClaims
      : testClaims
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line.length > 0);

    if (!trimmedUrl || claims.length === 0) return;

    setError(null);
    setTestResult(null);
    setLogs([]);
    setLoading(true);

    try {
      const data = await testVerify(
        trimmedUrl,
        claims,
        (message) => {
          setLogs((prev) => [...prev, message]);
        },
        agentVersion,
      );
      setTestResult(data);
    } catch (err: any) {
      setError(err.message || "Test verification failed");
    } finally {
      setLoading(false);
    }
  };

  // ============================================
  // Render the page
  // ============================================
  return (
    // Full-page container: surface-0 (darkest layer) as the page background.
    // Using the surface color system creates visual depth when cards use surface-2.
    <div className="bg-surface-0 min-h-screen font-sans text-white">
      {/* === Header bar === */}
      {/* Surface-1 background with a subtle border gives the header its own layer,
          creating visual separation from the page content. */}
      <header className="bg-surface-1/80 border-b border-white/[0.06] px-6 py-4 backdrop-blur-sm">
        <div className="mx-auto flex max-w-[640px] items-center gap-2">
          <h1 className="text-brand text-lg font-bold tracking-tight">LarpScan</h1>
          <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-gray-500">beta</span>
        </div>
      </header>

      {/* === Main content area === */}
      <main className="mx-auto max-w-[640px] px-4 pt-14 pb-16">
        {/* === Hero section === */}
        <div className="mb-10 text-center">
          <h2 className="mb-3 text-[32px] font-bold tracking-tight text-white">
            {testMode ? "Test Browser Agent" : "Check a Token"}
          </h2>
          <p className="text-[15px] leading-relaxed text-gray-400">
            {testMode
              ? "Paste a website URL and write claim verification instructions"
              : "Paste a contract address to scan for real utility"}
          </p>
          <button
            onClick={() => {
              setTestMode(!testMode);
              setError(null);
              setResult(null);
              setTestResult(null);
              setStructuredClaims(null);
              setLogs([]);
            }}
            className="mt-3 text-[12px] text-gray-500 underline decoration-gray-700 underline-offset-2 transition-colors
              hover:text-gray-400"
          >
            {testMode ? "Back to token check" : "Test Browser Agent"}
          </button>
        </div>

        {/* === Search form (normal mode) === */}
        {!testMode && (
          <form onSubmit={handleSubmit} className="mb-8 flex gap-2">
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Token address or X link (x.com/...)"
              autoComplete="off"
              spellCheck={false}
              required
              className="input-glow bg-surface-2 focus:border-brand/40 flex-1 rounded-xl border border-white/[0.08] px-4
                py-3 font-mono text-sm text-white placeholder-gray-500 transition-all duration-200 focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading}
              className="btn-glow bg-brand rounded-xl px-6 py-3 text-sm font-semibold text-white transition-all
                duration-200 hover:brightness-110 disabled:cursor-not-allowed disabled:bg-white/[0.06]
                disabled:text-gray-500 disabled:shadow-none"
            >
              {loading ? "Checking..." : "Check"}
            </button>
          </form>
        )}

        {/* === Test form (test mode) === */}
        {testMode && (
          <form onSubmit={handleTestSubmit} className="mb-8 flex flex-col gap-3">
            {/* Version selector pills */}
            <div className="flex items-center gap-1.5 self-center">
              {(["v1", "v2", "v3", "both"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setAgentVersion(v)}
                  className={`rounded-lg px-3 py-1 text-[11px] font-medium transition-all duration-150 ${
                  agentVersion === v
                      ? "bg-brand text-white"
                      : "bg-surface-2 border border-white/[0.08] text-gray-500 hover:text-gray-400"
                  }`}
                >
                  {v === "both" ? "Both" : v.toUpperCase()}
                </button>
              ))}
            </div>
            <input
              type="url"
              value={testUrl}
              onChange={(e) => setTestUrl(e.target.value)}
              placeholder="Website URL (e.g. https://uniswap.org)"
              autoComplete="off"
              spellCheck={false}
              required
              className="input-glow bg-surface-2 focus:border-brand/40 rounded-xl border border-white/[0.08] px-4 py-3
                text-sm text-white placeholder-gray-500 transition-all duration-200 focus:outline-none"
            />
            {/* Structured claims (from "Send to Browser Agent") or manual textarea */}
            {structuredClaims ? (
              <div className="bg-surface-2 rounded-xl border border-white/[0.08] p-3">
                {/* Header with count + clear button */}
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[11px] font-medium text-gray-400">
                    {structuredClaims.length} structured claim{structuredClaims.length !== 1 ? "s" : ""} loaded
                  </span>
                  <button
                    type="button"
                    onClick={() => setStructuredClaims(null)}
                    className="text-[11px] text-gray-500 transition-colors hover:text-gray-400"
                  >
                    Clear
                  </button>
                </div>
                {/* Read-only summary of each claim + its verify hint */}
                <ul className="flex flex-col gap-1">
                  {structuredClaims.map((c, i) => (
                    <li key={i} className="text-[12px] text-gray-400">
                      <span className="font-medium text-gray-300">{c.claim}</span>
                      <span className="ml-1.5 text-gray-600">— {c.verify}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <textarea
                value={testClaims}
                onChange={(e) => setTestClaims(e.target.value)}
                placeholder={
                  "One claim per line, e.g.:\nLook for a swap interface where users can trade tokens\nCheck if there is a staking or yield farming feature\nVerify the site has a working bridge between chains"
                }
                rows={5}
                required
                className="input-glow bg-surface-2 focus:border-brand/40 resize-none rounded-xl border
                  border-white/[0.08] px-4 py-3 text-sm leading-relaxed text-white placeholder-gray-500 transition-all
                  duration-200 focus:outline-none"
              />
            )}
            <button
              type="submit"
              disabled={loading}
              className="btn-glow bg-brand self-end rounded-xl px-6 py-3 text-sm font-semibold text-white transition-all
                duration-200 hover:brightness-110 disabled:cursor-not-allowed disabled:bg-white/[0.06]
                disabled:text-gray-500 disabled:shadow-none"
            >
              {loading ? "Testing..." : "Test"}
            </button>
          </form>
        )}

        {/* === Error message === */}
        {error && (
          <div
            className="animate-fade-in mb-4 rounded-xl border border-red-500/20 bg-red-500/[0.08] p-4 text-center
              text-sm text-red-400"
          >
            {error}
          </div>
        )}

        {/* === Live progress log === */}
        {/* Stays visible after the check completes so the user can review
            the full pipeline. Only hidden when a NEW search starts. */}
        {logs.length > 0 && (
          <div className="bg-surface-2 mb-4 rounded-xl border border-white/[0.06] p-4">
            {/* Spinner + status header */}
            <div className="mb-3 flex items-center gap-2">
              {loading ? (
                <>
                  <div
                    className="border-surface-3 border-t-brand h-3.5 w-3.5 animate-[spin_0.8s_linear_infinite]
                      rounded-full border-2"
                  />
                  <span className="text-[11px] font-medium text-gray-400">Processing...</span>
                </>
              ) : (
                <span className="text-[11px] text-gray-500">Log ({logs.length} lines)</span>
              )}
            </div>
            {/* Scrollable log container with custom scrollbar styling */}
            <div className="custom-scrollbar max-h-[220px] overflow-y-auto">
              {logs.map((line, i) => (
                <div key={i} className="font-mono text-[11px] leading-5 text-gray-500">
                  <span className="mr-2 text-gray-600/60 select-none">{String(i + 1).padStart(2, "0")}</span>
                  {line}
                </div>
              ))}
              <div ref={logEndRef} />
            </div>
          </div>
        )}

        {/* === Result: token card + optional twitter claims (normal mode) === */}
        {!testMode && result && (
          <div className="animate-fade-in">
            <TokenCard token={result.token} tier1={result.tier1} />
            {result.twitter && (
              <TwitterClaims
                twitter={result.twitter}
                website={result.token.website}
                onSendToAgent={(claims, website) => {
                  // Pre-fill the browser agent test form with the structured claims
                  // and the token's website URL, then switch to test mode.
                  setTestUrl(website);
                  setStructuredClaims(claims);
                  setTestResult(null);
                  setLogs([]);
                  setError(null);
                  setTestMode(true);
                }}
              />
            )}
          </div>
        )}

        {/* === Test result: single version === */}
        {testMode && testResult?.verification && !testResult.v1 && !testResult.v2 && (
          <div className="animate-fade-in">
            <ClaimVerification verification={testResult.verification} label={agentVersion.toUpperCase()} />
          </div>
        )}

        {/* === Test result: both versions (renders whichever succeeded) === */}
        {testMode && (testResult?.v1 || testResult?.v2) && (
          <div className="animate-fade-in flex flex-col gap-3">
            {testResult.v1 && <ClaimVerification verification={testResult.v1.verification} label="V1" />}
            {testResult.v2 && <ClaimVerification verification={testResult.v2.verification} label="V2" />}
          </div>
        )}
      </main>
    </div>
  );
};

export default App;
