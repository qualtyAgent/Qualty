// ============================================
// types.ts — v3 internal type definitions
// ============================================
// All interfaces used by the v3 multi-agent verification system.
// These are internal to browserAgent3/ — shared types like ClaimVerification
// are imported from the top-level types.ts.

// Types shared across the verification system
import { ClaimVerification, ClaimStatus, VerifyClaim, VerificationResult } from "../types";

// Re-export shared types so other v3 modules can import from one place
export type { ClaimVerification, ClaimStatus, VerifyClaim, VerificationResult };

// A single piece of structured evidence gathered by the Investigator.
// Every report_evidence call produces one of these.
export interface EvidenceArtifact {
  type: "ui" | "api" | "doc" | "code" | "negative"; // What kind of evidence
  claim_fragment: string; // Which part of the claim this addresses
  location: string; // URL + how to reproduce (click path or CSS selector)
  payload: string; // Exact data: status codes, text snippets, API responses
  strength: "strong" | "medium" | "weak"; // How convincing this evidence is
}

// Deterministic analysis of the website before any LLM calls.
// Extracted by runPreflight() to give the Strategist useful context.
export interface PreflightReport {
  techSignals: string[]; // Framework hints: "Next.js", "React", "Vue", etc.
  navLinks: string[]; // All <a> hrefs from <nav> elements
  footerLinks: string[]; // All <a> hrefs from <footer> elements
  knownEndpoints: { url: string; status: number }[]; // HEAD request results for common API paths
  authHints: string[]; // "cloudflare", "wallet-connect", "login-form", etc.
  cloudflare: boolean; // Whether the site is behind Cloudflare challenge
}

// A persisted learning from a past investigation.
// Loaded by the Strategist to inform future strategies.
export interface Learning {
  id: string; // Unique ID (random hex)
  created: string; // ISO timestamp
  score: number; // Quality score — starts at 1.0, decays on failure
  site_pattern: string; // Generic pattern description (not site-specific)
  obstacle: string; // What problem was encountered
  solution: string; // How it was solved
  proof_sketch: string; // Concrete proof that the solution worked
  claim_keywords: string[]; // Keywords for matching against future claims
  times_used: number; // How many times this learning was retrieved
  times_succeeded: number; // How many times it led to a successful verdict
}

// Response from the Opus Advisor when the Investigator is stuck.
export interface OpusResponse {
  strategy: string; // What to try next
  steps: string[]; // Specific actions to take
  verdict_recommendation: ClaimStatus | null; // Advisory — Judge decides
  reasoning: string; // Why this approach should work
  learnable: boolean; // Whether this strategy is worth saving
  learning_summary: string; // Generic pattern description for the learning
}

// Output from the Judge agent.
export interface JudgeVerdict {
  status: "verified" | "unverified" | "retry"; // The verdict
  evidence: string; // Concise summary (under 150 chars)
  detail: string; // Nuance: "fully functional", "exists but broken", etc.
  feedback?: string; // If retry: specific instructions for the Investigator
}

// Result of verifying a single claim (internal — includes learning metadata).
export interface SingleClaimResult {
  result: ClaimVerification; // The final verdict for this claim
  opusUsed: boolean; // Whether Opus was consulted
  opusResponse?: OpusResponse; // Opus's response (if used)
  evidence: EvidenceArtifact[]; // All evidence gathered
  sonnetInputTokens: number; // Sonnet token usage
  sonnetOutputTokens: number;
  opusInputTokens: number; // Opus token usage
  opusOutputTokens: number;
  sonnetCalls: number; // Number of Sonnet API calls
  opusCalls: number; // Number of Opus API calls
  usedLearningIds: string[]; // Which learnings were used
}
