// ============================================
// wallet-safety.ts -- Node.js-side LLM review bridge for unknown Solana programs
// ============================================
// When the browser-side pre-sign hook encounters a transaction that calls an
// unknown Solana program (not in the whitelist or blacklist), it needs an LLM
// to make a safety judgment. But LLM API calls can't run in the browser IIFE
// (no Anthropic SDK, no API key). So we use Playwright's context.exposeBinding()
// to create a bridge: the browser calls window.__reviewUnknownProgram__(data),
// which Playwright routes to this Node.js function, which calls the Anthropic API,
// and returns the result back to the browser.
//
// BRIDGE PATTERN:
//   Browser IIFE                     Node.js (this file)
//   ─────────────                    ────────────────────
//   await __reviewUnknownProgram__   → reviewUnknownProgram(data)
//     (JSON string)                      → anthropic.messages.create()
//   ← JSON string result                ← { approve, reason }
//
// WHY SONNET (NOT OPUS)?
//   The unknown program review needs to be fast — it happens during transaction
//   signing, which blocks the browser. Sonnet is ~3x faster than Opus and costs
//   6x less. For a binary approve/reject decision with structured output, Sonnet's
//   reasoning is more than sufficient. We already use Sonnet for the Investigator
//   agent's step-by-step decisions for the same speed/cost reasons.
//
// SAFETY-FIRST DEFAULT:
//   Per locked decision, the LLM defaults to REJECT when ambiguous. This function
//   also returns REJECT on any error (API failure, JSON parse error, timeout).
//   False negatives (rejecting a safe program) are recoverable — the investigation
//   continues, just without that transaction. False positives (approving a drainer)
//   could result in fund loss — not recoverable.

// ============================================
// Imports
// ============================================

// anthropic: The Anthropic API client singleton, configured with ANTHROPIC_API_KEY
// from the environment. Created once in config.ts and shared across all modules.
// SONNET_MODEL: The Claude Sonnet model ID string (e.g., 'claude-sonnet-4-5-20250929').
// Using Sonnet for speed/cost balance during real-time transaction review.
import { anthropic, SONNET_MODEL } from '../config';

// ============================================
// Input/output types for the review bridge
// ============================================
// These define the JSON shapes passed between the browser and Node.js.
// The browser serializes the request as JSON, sends it through exposeBinding,
// and this function parses it, calls the LLM, and returns JSON.

/** The JSON shape the browser sends through exposeBinding */
interface ReviewRequest {
  // Base58-encoded Solana program ID being called by the unknown instruction.
  // Example: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"
  programId: string;

  // Hex-encoded instruction data bytes. The LLM uses this to look for
  // recognizable patterns (though it primarily relies on program ID context).
  dataHex: string;

  // The URL of the page where the transaction originated. Provides context
  // about what site is requesting the transaction — a known DeFi protocol
  // vs. an unknown page raises different risk levels.
  currentUrl: string;

  // The claim being investigated (e.g., "Token holders get 10% APY").
  // Helps the LLM understand WHY the agent is on this page and whether
  // the transaction makes sense in context.
  claimContext: string;
}

/** The JSON shape returned to the browser */
interface ReviewResponse {
  // Whether the LLM approves the unknown program interaction.
  // true = proceed with signing (classified as 'caution' in evidence)
  // false = reject the transaction (classified as 'dangerous' in evidence)
  approve: boolean;

  // Brief explanation of the approval/rejection decision.
  // Included in the DecodedInstruction.reason field for the Judge agent.
  // Example: "Standard AMM swap instruction — program matches known DEX pattern"
  // Example: "Unknown program with suspicious token approval pattern — rejecting"
  reason: string;
}

// ============================================
// reviewUnknownProgram — Main export
// ============================================

/**
 * Reviews an unknown Solana program interaction using Claude Sonnet.
 *
 * This function is called from the browser via Playwright's exposeBinding mechanism.
 * The browser-side IIFE serializes the review request as a JSON string, which arrives
 * here as the `data` parameter. We parse it, send it to Claude Sonnet for analysis,
 * and return a JSON string with the approve/reject decision.
 *
 * ERROR HANDLING:
 *   Any error (API failure, JSON parse error, timeout, unexpected response) results
 *   in a REJECT response. This is the safety-first default — we'd rather reject a
 *   safe program than approve a dangerous one. The investigation can continue without
 *   the rejected transaction.
 *
 * @param data - JSON string from the browser containing { programId, dataHex, currentUrl, claimContext }
 * @returns JSON string with { approve: boolean, reason: string }
 */
export async function reviewUnknownProgram(data: string): Promise<string> {
  try {
    // ---- Step 1: Parse the incoming JSON from the browser ----
    // The browser IIFE serialized the request as JSON.stringify({ programId, dataHex, ... })
    const request: ReviewRequest = JSON.parse(data);

    // Log the review request for debugging and audit trail.
    // We log the program ID and URL but NOT the full data hex (could be very long).
    console.log(`[Wallet Safety] Reviewing unknown program: ${request.programId} ` + `on page: ${request.currentUrl}`);

    // ---- Step 2: Call Claude Sonnet for the safety review ----
    // We use a structured system prompt that:
    //   - Establishes the role (Solana transaction safety reviewer)
    //   - Provides all available context (program ID, data, URL, claim)
    //   - Lists known dangerous patterns to watch for
    //   - Instructs to default to REJECT when ambiguous
    //   - Requires a specific JSON response format
    const response = await anthropic.messages.create({
      model: SONNET_MODEL,

      // 256 tokens is enough for a short JSON response with a brief reason.
      // The response is just { "approve": true/false, "reason": "one sentence" }.
      max_tokens: 256,

      // Temperature 0 for deterministic safety decisions.
      // We want the same input to always produce the same output — safety
      // decisions should be consistent and reproducible, not creative.
      temperature: 0,

      // System prompt establishes context and rules for the safety review.
      system: [
        'You are a Solana transaction safety reviewer for an automated browser investigation agent.',
        '',
        'CONTEXT: An automated browser agent is investigating a website to verify claims about a Solana token.',
        'A transaction requires signing that interacts with an unknown Solana program (not in our whitelist).',
        'Your job: determine if this program interaction is likely safe or potentially dangerous.',
        '',
        'KNOWN DANGEROUS PATTERNS (always reject):',
        '- Drainer contracts that transfer tokens/SOL to attacker wallets',
        '- Token approval exploits (granting unlimited spend authority to unknown addresses)',
        '- Account ownership transfers (changing the owner of a token account)',
        '- Programs that request more authority than their stated purpose requires',
        '- Programs associated with known phishing or scam infrastructure',
        '',
        'SAFETY-FIRST RULE: When ambiguous or uncertain, REJECT. A false rejection is recoverable',
        '(the investigation continues without this transaction). A false approval could result in fund loss.',
        '',
        'Respond with ONLY a JSON object (no markdown, no explanation outside JSON):',
        '{ "approve": boolean, "reason": "brief one-sentence explanation" }',
      ].join('\n'),

      // User message provides the specific transaction details for review.
      messages: [
        {
          role: 'user',
          content: [
            `Program ID: ${request.programId}`,
            `Instruction data (hex): ${request.dataHex}`,
            `Current page URL: ${request.currentUrl}`,
            `Investigation context: ${request.claimContext}`,
            '',
            'Should this program interaction be approved or rejected?',
          ].join('\n'),
        },
      ],
    });

    // ---- Step 3: Parse the LLM response ----
    // Extract the text content from the Anthropic response.
    // The response.content array contains content blocks — we want the first text block.
    const textBlock = response.content.find((block) => block.type === 'text');

    // If no text block found (shouldn't happen, but defensive coding), reject.
    if (!textBlock || textBlock.type !== 'text') {
      console.warn('[Wallet Safety] LLM response contained no text block — defaulting to REJECT');
      return JSON.stringify({ approve: false, reason: 'LLM response contained no text content' });
    }

    // Strip markdown code fences if present (```json ... ```).
    // Some LLMs wrap JSON in code fences despite being told not to.
    // This is the same pattern used throughout the codebase (twitter-agent, browser-agent).
    const rawText = textBlock.text.trim();
    const cleanedText = rawText.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');

    // Parse the JSON response from the LLM.
    const result: ReviewResponse = JSON.parse(cleanedText);

    // Validate the response has the expected shape.
    // If the LLM returned something unexpected, default to REJECT.
    if (typeof result.approve !== 'boolean' || typeof result.reason !== 'string') {
      console.warn('[Wallet Safety] LLM response has unexpected shape — defaulting to REJECT');
      return JSON.stringify({ approve: false, reason: 'LLM response had unexpected format' });
    }

    // Log the review result for debugging and audit trail.
    console.log(
      `[Wallet Safety] Review result for ${request.programId}: ` +
        `${result.approve ? 'APPROVED' : 'REJECTED'} — ${result.reason}`,
    );

    // ---- Step 4: Return the result as a JSON string ----
    // The browser IIFE will JSON.parse() this to get { approve, reason }.
    return JSON.stringify({ approve: result.approve, reason: result.reason });
  } catch (error) {
    // ---- Error handling: ALWAYS reject on any failure ----
    // This is the safety-first default. Possible errors:
    //   - JSON.parse failed (malformed input from browser or malformed LLM response)
    //   - Anthropic API call failed (network error, rate limit, API key issue)
    //   - Unexpected exception during processing
    //
    // In all cases, we reject the transaction. The investigation continues —
    // the IIFE just won't sign this particular transaction.
    const errorMessage = error instanceof Error ? error.message : String(error);

    console.error(`[Wallet Safety] Review failed for unknown program — defaulting to REJECT: ${errorMessage}`);

    return JSON.stringify({
      approve: false,
      reason: `LLM review failed: ${errorMessage}`,
    });
  }
}
