// ============================================
// App.tsx — Main page layout and application logic
// ============================================
// This is the root component that renders the entire LarpScan page.
// It handles:
// 1. The visual layout (background, header, hero, form)
// 2. Application state (address input, loading, error, results)
// 3. Making the API call when the user submits a token address
// 4. Conditionally rendering the right UI (loading spinner / error / results)
//
// The background uses pulsating gradient spheres inspired by stream-dot-fun's
// WithPulsatingSpheres.tsx — two fixed-position radial gradients that slowly
// scale and fade, creating an ambient purple glow effect.

import { useState } from "react";
import type { FormEvent } from "react";
import { checkToken } from "./api/client";
import type { CheckResult } from "./api/client";
import { TokenCard } from "./components/TokenCard";
import { TwitterClaims } from "./components/TwitterClaims";

export default function App() {
  // ============================================
  // State management with React hooks
  // ============================================
  // useState creates a piece of reactive state — when it changes, React
  // automatically re-renders the component to reflect the new value.
  //
  // Each useState returns [currentValue, setterFunction]:
  //   - address: the text in the input field
  //   - loading: true while the API call is in progress
  //   - error: error message string, or null if no error
  //   - result: the API response data, or null if no result yet

  const [address, setAddress] = useState("");          // Input field value
  const [loading, setLoading] = useState(false);       // Is the API call in progress?
  const [error, setError] = useState<string | null>(null);     // Error message (or null)
  const [result, setResult] = useState<CheckResult | null>(null); // API response (or null)

  // ============================================
  // Form submission handler
  // ============================================
  // Called when the user clicks "Check" or presses Enter.
  // Makes the API call and updates state based on the response.
  async function handleSubmit(e: FormEvent) {
    // Prevent the default form behavior (which would refresh the page).
    // We want to handle the submission with JavaScript/React instead.
    e.preventDefault();

    // Don't submit if the input is empty (after trimming whitespace)
    const trimmed = address.trim();
    if (!trimmed) return;

    // Reset state for a new search:
    // - Clear any previous error and result
    // - Set loading to true (shows the spinner, disables the button)
    setError(null);
    setResult(null);
    setLoading(true);

    try {
      // Call our API client function — it makes the fetch request,
      // parses the response, and throws if there's a real error.
      const data = await checkToken(trimmed);
      // Success! Store the result (this triggers a re-render showing the card)
      setResult(data);
    } catch (err: any) {
      // Something went wrong — show the error message.
      // err.message comes from either our API (e.g. "Token not found")
      // or a network error (e.g. "Failed to fetch").
      setError(err.message || "Failed to check token. Please try again.");
    } finally {
      // "finally" runs whether the try succeeded or failed.
      // Always stop the loading spinner when the request completes.
      setLoading(false);
    }
  }

  // ============================================
  // Render the page
  // ============================================
  return (
    // Full-page container: black background, white text, full viewport height.
    // "relative" creates a positioning context for the fixed background spheres.
    // "overflow-hidden" prevents the spheres from creating horizontal scrollbars.
    <div className="relative min-h-screen overflow-hidden bg-black font-sans text-white">

      {/* ============================================
          Pulsating background spheres
          ============================================
          Two large radial gradient circles that slowly pulse (scale + fade).
          Inspired by stream-dot-fun's WithPulsatingSpheres.tsx.

          How it works:
          - Each sphere is a fixed-position div with a radial gradient background
          - The gradient goes from our brand purple (at the center) to transparent
          - animate-pulse-glow applies our custom keyframes (scale 0.85→1.1, opacity 0.35→0.6)
          - The second sphere has a negative animation delay (-2.5s) so they pulse
            out of sync, creating a breathing effect
          - z-0 places them behind all content (which uses z-10) */}
      <div
        className="fixed left-0 top-0 z-0 h-[33vw] w-[33vw] origin-top-left animate-pulse-glow
          bg-[radial-gradient(circle_at_0%_0%,#7c5cfc_30%,transparent_70%)]"
      />
      <div
        className="fixed bottom-0 right-0 z-0 h-[33vw] w-[33vw] origin-bottom-right animate-pulse-glow
          bg-[radial-gradient(circle_at_100%_100%,#7c5cfc_30%,transparent_70%)]
          [animation-delay:-2.5s]"
      />

      {/* ============================================
          Page content (sits above the background spheres)
          ============================================
          z-10 ensures all content renders above the z-0 background spheres. */}
      <div className="relative z-10">

        {/* === Header bar === */}
        {/* Simple header with just the LarpScan logo/name.
            border-b creates a subtle bottom border for visual separation. */}
        <header className="border-b border-white/10 px-6 py-4">
          <h1 className="text-xl font-bold text-brand">LarpScan</h1>
        </header>

        {/* === Main content area === */}
        {/* Centered column with max-width for readability on wide screens.
            mx-auto = auto left/right margins = horizontal centering. */}
        <main className="mx-auto max-w-[640px] px-4 pb-10 pt-16">

          {/* === Hero section === */}
          {/* Centered title + subtitle explaining what to do */}
          <div className="mb-8 text-center">
            <h2 className="mb-2 text-[28px] font-bold text-white">
              Check a Token
            </h2>
            <p className="text-sm text-gray-500">
              Paste a token contract address (Solana or Base) to check if it has a real website
            </p>
          </div>

          {/* === Search form === */}
          {/* Horizontal flex layout: text input takes most space, button on the right.
              gap-2 adds a small space between the input and button. */}
          <form onSubmit={handleSubmit} className="mb-6 flex gap-2">
            {/* Contract address input field.
                - flex-1 makes it fill all available horizontal space
                - bg-white/5 gives a very subtle light background on black
                - border-white/20 creates a faint white border
                - focus:border-brand/70 highlights the border with purple on focus
                - focus:outline-none removes the default browser blue outline
                - transition-colors adds smooth animation to border color changes */}
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Enter token address (Solana or 0x...)"
              autoComplete="off"
              spellCheck={false}
              required
              className="flex-1 rounded-lg border border-white/20 bg-white/5 px-4 py-3 font-mono text-sm
                text-white placeholder-white/40 transition-colors duration-200
                focus:border-brand/70 focus:outline-none"
            />

            {/* Submit button.
                - disabled={loading} grays it out and prevents double-clicks during API calls
                - bg-brand is our purple, hover:bg-brand/75 lightens it slightly on hover
                - disabled:bg-white/10 makes it look inactive when loading
                - disabled:cursor-not-allowed shows the "no" cursor */}
            <button
              type="submit"
              disabled={loading}
              className="rounded-lg bg-brand px-6 py-3 text-sm font-semibold text-white
                transition-colors duration-200 hover:bg-brand/75
                disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40"
            >
              {/* Change button text while loading to give the user feedback */}
              {loading ? "Checking..." : "Check"}
            </button>
          </form>

          {/* ============================================
              Conditional rendering: error / loading / result
              ============================================
              React renders different UI based on state. Only ONE of these
              three sections shows at a time (they're mutually exclusive
              because we clear error/result when starting a new search).

              The && pattern is a React idiom:
                {condition && <JSX />}
              If condition is truthy, render the JSX. If falsy, render nothing. */}

          {/* === Error message === */}
          {/* Red-tinted box with error text. Only shows when error state is set. */}
          {error && (
            <div className="rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-center text-sm text-red-400">
              {error}
            </div>
          )}

          {/* === Loading spinner === */}
          {/* Centered spinner + text. Only shows during API call. */}
          {loading && (
            <div className="py-10 text-center text-gray-500">
              {/* The spinner is a circle with one purple border segment.
                  animate-[spin_0.8s_linear_infinite] uses our @keyframes spin
                  from index.css to rotate it continuously.
                  border-t-brand makes just the top border segment purple. */}
              <div className="mx-auto mb-3 h-8 w-8 rounded-full border-[3px] border-surface-3 border-t-brand animate-[spin_0.8s_linear_infinite]" />
              <p>Fetching token data...</p>
            </div>
          )}

          {/* === Result: token card + optional twitter claims === */}
          {/* Only shows when we have a result from the API. */}
          {result && (
            <div>
              {/* Main token info card (image, name, badges, links, meta) */}
              <TokenCard token={result.token} tier1={result.tier1} />

              {/* X/Twitter claims section — only rendered if we got twitter data.
                  The && short-circuit means: if result.twitter is null/undefined,
                  don't render TwitterClaims at all. */}
              {result.twitter && <TwitterClaims twitter={result.twitter} />}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
