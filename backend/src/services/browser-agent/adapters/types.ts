import { ExtractedClaim } from '../types';

export interface DeterministicProbe {
  kind: 'http';
  url: string;
  method: 'GET' | 'HEAD';
  note: string;
}

/**
 * Domain-specific adapter that activates per-claim based on claim text + pass condition.
 * Each claim is matched independently — a launchpad site can have one claim matched by
 * the launchpad adapter and another claim with no adapter at all.
 *
 * All methods are required. Adapters return `[]` or `null` for methods that don't apply.
 */
export interface ClaimAdapter {
  /** Short identifier for logging (e.g. "launchpad", "git-style"). */
  id: string;

  /**
   * Tie-breaker when multiple adapters match the same claim.
   * Higher = preferred. Range 0–1.
   */
  confidence: number;

  /**
   * Primary gate: returns true if this adapter is relevant for the given claim.
   * Checked against `claim.claim` and `claim.passCondition` — not site-level signals.
   */
  matchesClaim(claim: ExtractedClaim): boolean;

  /** Advisory hints injected into the preflight context block for the investigator. */
  claimHints(claim: ExtractedClaim): string[];

  /** Deterministic HTTP probe URLs for the evidence gate fallback. */
  deterministicProbes(baseUrl: string, claim: ExtractedClaim): DeterministicProbe[];

  /**
   * Hard directive injected into the investigator's system prompt as an
   * `ADAPTER DIRECTIVE:` block. Unlike claimHints (advisory), this is a mandatory
   * protocol the investigator must follow. Returns null when no directive applies.
   */
  investigatorDirective(claim: ExtractedClaim): string | null;

  /**
   * Evidence patterns the Judge must see before returning "verified".
   * Appended to the Judge's activation summary as a deterministic gate —
   * if any listed artifact is missing, the Judge is told NOT to return "verified".
   * Returns null when no special proof requirements apply.
   */
  requiredProofArtifacts(claim: ExtractedClaim): string[] | null;
}
