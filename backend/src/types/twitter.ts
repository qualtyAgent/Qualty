// Cost breakdown for a single token check.
// Tracks how much each API call cost so we can display it in the frontend.
export interface CostBreakdown {
  socialData: number; // SocialData API cost (profile lookup + tweets fetched)
  llm: number; // LLM input + output token cost
  total: number; // Sum of all costs above
}

// A single extracted claim from the LLM — structured so a browser agent
// can later use the `verify` field as a test instruction to check the website.
export interface ExtractedClaim {
  claim: string; // Short display label, e.g. "Token swap aggregator"
  mentions: number; // How many tweets referenced this claim
  verify: string; // Actionable test instruction for browser agent
  details?: string[]; // Sub-features, updates, or specifics that fall under this claim
}

export interface TwitterAnalysis {
  handle: string;
  bio: string;
  followers: number;
  claims: ExtractedClaim[]; // Sonnet-extracted claims with verification instructions
  tweetsUsed?: string[]; // All tweets sent to the LLM for claim extraction
  cost?: CostBreakdown; // Per-check cost breakdown (only present when APIs were called)
}
