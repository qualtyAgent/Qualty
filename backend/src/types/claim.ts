/**
 * A single claim extracted by the LLM from a project's tweets.
 * Pairs a short display label with a pass condition that tells the
 * browser agent exactly what to look for when verifying.
 */
export interface ExtractedClaim {
  /**
   * Factual assertion extracted by the LLM from the project's tweets.
   *
   * @example "Integrates with Raydium for token swaps"
   */
  claim: string;
  /**
   * Acceptance criteria for the browser agent — the observable
   * outcome that proves the claim true.
   *
   * @example "Pass if the site shows a working swap interface connected to Raydium"
   */
  passCondition: string;
}
