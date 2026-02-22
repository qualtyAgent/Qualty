/**
 * A single claim extracted by the LLM from a project's tweets.
 * Pairs a short display label with a pass condition that tells the
 * browser agent exactly what to look for when verifying.
 */
export interface ExtractedClaim {
  /** Short display label, e.g. `"Token swap aggregator"`. */
  claim: string;
  /** Observable outcome that proves the claim, e.g. `"Pass if swap returns a price quote after entering amounts"`. */
  passCondition: string;
}
