// ============================================
// tools/fetchTokenAddress.ts — Fetch real Solana token addresses
// ============================================
// Lets the Investigator LLM fetch contextually appropriate token
// addresses from external APIs. Instead of always using Wrapped SOL,
// the LLM can reason about the site context and pick the right source:
//   - live_pump → currently live-streaming tokens on pump.fun
//   - (future sources added via tokenProviders.ts)
//
// The LLM controls which source and how many tokens to fetch.
// Returns mint addresses with metadata so the LLM can type them
// into input fields using the type_text tool.

import { fetchTokens, getAvailableSources, TokenResult } from '../utils/tokenProviders';

// ============================================
// executeFetchTokenAddress — tool handler for fetch_token_address
// ============================================
// Extracts source + limit from the LLM's tool input, calls the
// provider registry, and formats the result as readable text.
// Follows the same return pattern as httpRequest.ts.
export async function executeFetchTokenAddress(
  toolInput: Record<string, unknown>,
): Promise<{ text: string; guidanceRequested: boolean }> {
  // Extract params from the LLM's tool call
  const source = toolInput.source as string;
  const limit = (toolInput.limit as number) || 1; // Default to 1 token

  // Validate that a source was provided
  if (!source) {
    return {
      text: `Missing "source" parameter. Available sources: ${getAvailableSources().join(', ')}`,
      guidanceRequested: false,
    };
  }

  try {
    // Call the provider registry — routes to the correct fetcher
    const tokens: TokenResult[] = await fetchTokens(source, limit);

    // If the provider returned nothing, either the source is unknown
    // or the API returned no results
    if (tokens.length === 0) {
      const available = getAvailableSources();
      if (!available.includes(source)) {
        return {
          text: `Unknown source "${source}". Available sources: ${available.join(', ')}`,
          guidanceRequested: false,
        };
      }
      return {
        text: `No tokens returned from source "${source}". The API may be temporarily unavailable.`,
        guidanceRequested: false,
      };
    }

    // Format results as readable text for the LLM
    // Each token gets its own line with mint, name, and symbol
    const lines = tokens.map((t, i) => `${i + 1}. ${t.mint} — ${t.name} ($${t.symbol})`);

    return {
      text:
        `Fetched ${tokens.length} token(s) from ${source}:\n${lines.join('\n')}\n\n` +
        'Use the mint address above with type_text to fill input fields.',
      guidanceRequested: false,
    };
  } catch (err: any) {
    // Network error, timeout, or API failure — tell the LLM what happened
    return {
      text: `fetch_token_address failed (source="${source}"): ${err.message}`,
      guidanceRequested: false,
    };
  }
}
