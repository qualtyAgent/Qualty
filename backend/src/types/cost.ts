/**
 * Cost breakdown for a single pipeline run.
 * Tracks how much each external API call cost so we can display it
 * in the frontend and monitor spend over time.
 */
export interface CostBreakdown {
  /** SocialData API cost (profile lookup + tweets fetched). */
  socialData: number;
  /** LLM input + output token cost. */
  llm: number;
  /** Sum of all costs above. */
  total: number;
}
