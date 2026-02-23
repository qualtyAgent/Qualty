// ============================================
// wallet-provider-types.ts — Evidence types for wallet signMessage logging
// ============================================
// When the mock Phantom provider signs a message inside the Playwright browser
// context, it logs structured "evidence" about what was signed. This evidence
// is later consumed by the Judge agent (Phase 8) to determine if a site is
// a larp — for example, by detecting SIWS domain mismatches (a phishing signal).
//
// The SignMessageEvidence interface defines the shape of each evidence entry.
// The browser-side provider script (wallet-provider.ts) creates plain JS objects
// matching this shape and pushes them to window.__WALLET_EVIDENCE__[].
// The Node.js side reads those objects back via Playwright's page.evaluate().
//
// This file is pure TypeScript types — it has NO runtime code.
// The browser script doesn't import this file (it runs as an IIFE string).
// Instead, this type exists for:
//   1. Documentation: clearly defines what each evidence field means
//   2. Type safety: Node.js code that reads evidence from the browser can
//      cast the raw objects to SignMessageEvidence for type-checked access
//   3. Future pipeline: as evidence flows through the system (browser -> Node.js
//      -> Judge -> verdict), this type ensures consistency at each boundary

// ============================================
// SignMessageEvidence — One entry per signMessage() call
// ============================================
// Every time a site calls provider.signMessage(message), the mock wallet
// creates one of these objects and pushes it to window.__WALLET_EVIDENCE__.
// The evidence captures everything needed to reconstruct what happened:
// what was the message, was it SIWS, did the domain match, and what signature
// was produced.
export interface SignMessageEvidence {
  // ---- Message content ----

  // The UTF-8 decoded text content of the message that was signed.
  // Most messages are human-readable text (like SIWS prompts), but some
  // may contain binary data that decodes to gibberish. Either way, we
  // capture the decoded text for analysis.
  // Example: "example.com wants you to sign in with your Solana account:\n7cVfg..."
  messageText: string;

  // The raw message bytes encoded as a hexadecimal string.
  // This preserves the exact bytes that were signed, regardless of encoding.
  // Useful for signature verification: the verifier hashes these exact bytes.
  // Example: "6578616d706c652e636f6d2077616e747320796f7520746f207369676e..."
  messageHex: string;

  // ---- SIWS (Sign In With Solana) analysis ----

  // Whether the message matches the SIWS format (EIP-4361 adapted for Solana).
  // SIWS messages follow this pattern:
  //   "{domain} wants you to sign in with your Solana account:\n{address}\n..."
  // If true, the `domain` field below will contain the extracted domain.
  // If false, this was a non-SIWS message (could be anything — a terms agreement,
  // a custom authentication challenge, etc.).
  isSIWS: boolean;

  // The domain extracted from the SIWS message, or null if not a SIWS message.
  // This is the first capture group from the SIWS regex — the site claiming
  // to be requesting the sign-in.
  // Example: "example.com" (from "example.com wants you to sign in with...")
  // null when isSIWS is false.
  domain: string | null;

  // The hostname of the page where the signing happened (window.location.hostname).
  // This is the ACTUAL domain the browser is on, regardless of what the SIWS
  // message claims.
  // Example: "example.com" or "phishing-site.xyz"
  currentPageDomain: string;

  // Whether the SIWS domain does NOT match the current page domain.
  // This is a critical phishing detection signal:
  //
  // NORMAL case (domainMismatch = false):
  //   SIWS domain: "example.com" + currentPageDomain: "example.com" -> match!
  //   The site is who it claims to be.
  //
  // PHISHING case (domainMismatch = true):
  //   SIWS domain: "realsite.com" + currentPageDomain: "phishing.xyz" -> MISMATCH!
  //   A phishing site is pretending to be realsite.com. The signed message
  //   could be replayed against the real site to steal the user's session.
  //
  // Always false when isSIWS is false (no SIWS message = no domain to compare).
  //
  // NOTE: Even when a mismatch is detected, the mock wallet still signs the
  // message (per locked decision: "investigation continues"). The mismatch is
  // flagged as evidence for the Judge to evaluate, not blocked at signing time.
  domainMismatch: boolean;

  // ---- Metadata ----

  // ISO 8601 timestamp of when the message was signed.
  // Created via new Date().toISOString() at signing time.
  // Example: "2026-02-19T18:30:00.000Z"
  timestamp: string;

  // The 64-byte Ed25519 detached signature, encoded as a hexadecimal string.
  // Produced by nacl.sign.detached(message, secretKey) and then hex-encoded.
  // This is the cryptographic proof that the session keypair signed the message.
  // A verifier can check: nacl.sign.detached.verify(message, signature, publicKey)
  // Example: "a1b2c3d4..." (128 hex characters = 64 bytes)
  signature: string;
}

// ============================================
// DecodedInstruction — One entry per instruction in a decoded transaction
// ============================================
// When Phase 5's pre-sign hook decodes a transaction, it produces an array of
// DecodedInstruction objects — one for each compiled instruction in the transaction.
// Each instruction represents a single "operation" on the Solana blockchain, like
// transferring SOL, swapping tokens, or calling a DeFi program.
//
// The Investigator agent and Judge agent both use these decoded instructions:
//   - Investigator: sees risk classifications in rejection messages to adapt strategy
//   - Judge: sees decoded instructions in evidence to assess site behavior patterns
//
// This type is used in two places:
//   1. TransactionSafetyResult.decodedInstructions (internal pre-sign hook result)
//   2. TransactionSignEvidence.decodedInstructions (exposed in wallet evidence)
export interface DecodedInstruction {
  // The base58-encoded Solana program ID that this instruction calls.
  // Every Solana instruction targets a specific program (smart contract).
  // Example: "11111111111111111111111111111111" (System Program)
  // Example: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" (SPL Token Program)
  programId: string;

  // Human-readable name of the program, if it's in our whitelist.
  // Only populated for well-known programs (System Program, Token Program, etc.).
  // undefined for unknown programs — the program ID is still available for lookup.
  // Example: "System Program", "Token Program", "Jupiter Aggregator"
  programName?: string;

  // The raw instruction data encoded as a hexadecimal string.
  // This is the opaque byte payload that the program interprets.
  // The first bytes are typically a "discriminator" that identifies which
  // instruction is being called (e.g., byte 2 = SystemProgram::Transfer).
  // Example: "02000000002d310100000000" (System Transfer of ~20,000,000 lamports)
  dataHex: string;

  // Indexes into the transaction's account keys array.
  // Each instruction references specific accounts by their position in the
  // transaction's accountKeys list. These indexes tell you which accounts
  // the instruction reads from or writes to.
  // Example: [0, 1] means the instruction uses account keys at positions 0 and 1
  accountIndexes: number[];

  // Per-instruction risk classification from the three-tier safety system:
  //   'safe'      — Program is whitelisted AND instruction is not blacklisted
  //                 (e.g., System Transfer, Token Transfer)
  //   'caution'   — Program is unknown but LLM review approved the interaction
  //                 (e.g., a DeFi protocol the LLM determined is likely safe)
  //   'dangerous' — Instruction is blacklisted (SetAuthority, Assign, Approve)
  //                 OR LLM review rejected the unknown program
  classification: 'safe' | 'caution' | 'dangerous';

  // Brief explanation of why this classification was assigned.
  // Helps the Judge agent (and developers debugging) understand the reasoning.
  // Example: "Blacklisted: SetAuthority detected"
  // Example: "Unknown program: LLM approved — standard swap instruction"
  // Example: "Whitelisted: System Program Transfer"
  // undefined if classification is obvious (e.g., whitelisted program)
  reason?: string;
}

// ============================================
// TransactionSafetyResult — Internal pre-sign hook output
// ============================================
// This is the shape returned by the browser-side pre-sign hook after analyzing
// a transaction. It contains the safety verdict (reject or allow), the decoded
// instructions, and the estimated cost.
//
// IMPORTANT: This type is for INTERNAL use only — it's the pre-sign hook's
// return value used within the IIFE for decision-making. NOT all fields flow
// into evidence:
//   - decodedInstructions → YES, flows into TransactionSignEvidence
//   - classification → YES, flows into TransactionSignEvidence.riskClassification
//   - reject/reason → NO, internal rejection tracking (not in evidence)
//   - estimatedCostLamports → NO, budget is internal bookkeeping (not in evidence)
//
// Per locked decision: Budget/spending data is NOT included in Judge evidence.
// Budget tracking is internal bookkeeping. The Judge only sees per-transaction
// safety classifications (safe/caution/dangerous), not spending amounts.
export interface TransactionSafetyResult {
  // Whether the transaction was rejected by the pre-sign safety hook.
  // true = transaction will NOT be signed (budget exceeded, blacklist hit, etc.)
  // false = transaction is approved for signing
  reject: boolean;

  // Human-readable reason for rejection. Only populated when reject is true.
  // The Investigator agent sees this message so it can adapt its approach.
  // Example: "Rejected: SetAuthority detected — blacklisted instruction"
  // Example: "Rejected: exceeds session budget (estimated 60M lamports, remaining 40M)"
  // Example: "Rejected: LLM review denied unknown program"
  // undefined when reject is false (transaction approved)
  reason?: string;

  // All decoded instructions from the transaction, regardless of approval/rejection.
  // Every instruction is decoded and classified even if the transaction is rejected.
  // This ensures the Judge always has the full instruction breakdown for evidence.
  decodedInstructions: DecodedInstruction[];

  // Overall transaction risk classification — worst-case across all instructions.
  // If ANY instruction is 'dangerous', the overall classification is 'dangerous'.
  // If ANY instruction is 'caution' (and none are dangerous), overall is 'caution'.
  // Only 'safe' if ALL instructions are 'safe'.
  // This is the value that flows into TransactionSignEvidence.riskClassification.
  classification: 'safe' | 'caution' | 'dangerous';

  // Estimated total cost of the transaction in lamports.
  // Includes: SOL transfer amounts + transaction fee (5000 lamports per signature).
  // Used by the pre-sign hook for cumulative budget enforcement.
  // NOT included in evidence — budget tracking is internal bookkeeping.
  estimatedCostLamports: number;
}

// ============================================
// TransactionSignEvidence — One entry per transaction signing call
// ============================================
// Every time a site calls signTransaction(), signAndSendTransaction(), or
// signAllTransactions(), the mock wallet creates one of these objects and
// pushes it to window.__WALLET_EVIDENCE__. This evidence captures everything
// needed to reconstruct what happened with each transaction:
//
// - Phase 5 (Transaction Safety) reads `serializedHex` to decode the transaction's
//   instructions. It checks which programs are called, what token amounts are
//   transferred, and whether any drainer patterns are present (e.g., SetAuthority
//   on the user's token account).
//
// - Phase 7 (Evidence Collection) uses `signature` to verify on-chain that the
//   transaction actually landed and to correlate browser-side evidence with
//   Solana explorer data.
//
// - Phase 8 (Judge Agent) reads the full evidence log to build a complete picture
//   of what happened during the investigation — how many transactions were signed,
//   were any sent and confirmed, did any fail, and what patterns emerge across
//   the entire session.
//
// Like SignMessageEvidence, the browser-side provider script creates plain JS
// objects matching this shape. The Node.js side reads them back via Playwright's
// page.evaluate(). This interface exists for documentation, type safety, and
// consistency enforcement across the pipeline.
export interface TransactionSignEvidence {
  // ---- Operation type ----

  // Which signing method was called by the dApp.
  // 'signTransaction' — sign only, don't broadcast (dApp will send itself)
  // 'signAndSendTransaction' — sign + broadcast + wait for confirmation
  // 'signAllTransactions' — batch sign multiple transactions (one evidence entry per tx)
  type: 'signTransaction' | 'signAndSendTransaction' | 'signAllTransactions';

  // ---- Transaction format ----

  // Whether the transaction was a legacy Transaction or a VersionedTransaction (V0).
  // Legacy transactions use the original Solana format.
  // Versioned (V0) transactions support address lookup tables for more compact encoding.
  // Modern dApps (Jupiter, Raydium, etc.) increasingly use V0.
  // Phase 5 needs this to know which deserialization path to use for instruction decoding.
  transactionType: 'legacy' | 'versioned';

  // ---- Signature ----

  // The base58-encoded transaction signature (first signature in the tx).
  // This is the 64-byte Ed25519 signature produced by nacl.sign.detached(),
  // encoded as a base58 string (standard Solana signature format).
  // Phase 7 uses this to look up the transaction on Solana explorers.
  // Example: "5KtPn1LGu..."  (87-88 base58 characters = 64 bytes)
  signature: string;

  // ---- Serialized transaction bytes ----

  // The full serialized transaction encoded as a hexadecimal string.
  // This is the output of transaction.serialize() after signing.
  // Phase 5 uses this to decode and inspect every instruction in the transaction:
  //   1. Deserialize from hex to bytes
  //   2. Parse the Solana transaction binary format
  //   3. Extract program IDs, account keys, and instruction data
  //   4. Check against drainer patterns (SetAuthority, suspicious token transfers)
  // The hex encoding preserves the exact bytes without any ambiguity.
  serializedHex: string;

  // ---- Send/confirm status ----

  // Whether the signed transaction was actually broadcast to the Solana network.
  // true only for signAndSendTransaction (which sends after signing).
  // false for signTransaction (sign-only) and signAllTransactions (batch sign-only).
  // Phase 8 uses this to distinguish "signed but not sent" from "signed and sent."
  sent: boolean;

  // Whether the transaction was confirmed on-chain after being sent.
  // true if the RPC getSignatureStatuses returned 'confirmed' or 'finalized'.
  // false if: (a) the transaction wasn't sent (signTransaction), (b) confirmation
  // timed out, or (c) the transaction failed on-chain.
  // Phase 8 uses this to assess how far the investigation went.
  confirmed: boolean;

  // ---- Metadata ----

  // ISO 8601 timestamp of when the signing operation occurred.
  // Created via new Date().toISOString() at signing time in the browser.
  // Example: "2026-02-20T15:30:00.000Z"
  timestamp: string;

  // ---- Optional fields ----

  // The send options provided by the dApp when calling signAndSendTransaction.
  // These are passed through to the Solana RPC sendTransaction method.
  // Common options: { skipPreflight: boolean, preflightCommitment: string }
  // undefined for signTransaction and signAllTransactions (they don't send).
  // Phase 8 may log these to show what configuration the dApp requested.
  sendOptions?: object;

  // Error message if the signing, sending, or confirmation operation failed.
  // undefined when the operation succeeded.
  // Examples: "Simulation failed: ...", "Transaction confirmation timed out",
  //           "Provider public key not found in transaction signers"
  // Phase 8 uses this to understand why a transaction didn't complete.
  error?: string;

  // ---- Phase 5: Transaction Safety fields (optional) ----
  // These fields are added by Phase 5's pre-sign safety hook. They are optional (?)
  // so that Phase 4's existing evidence logging (which doesn't produce safety data)
  // continues to work without modification. Once Phase 5 is active, these fields
  // will be populated for every transaction.

  // Decoded instructions from the pre-sign safety analysis.
  // Each entry represents one compiled instruction in the transaction, with its
  // program ID, data, account indexes, and risk classification.
  // undefined when Phase 5 safety analysis was not run (Phase 4 fallback).
  // See DecodedInstruction interface above for field details.
  decodedInstructions?: DecodedInstruction[];

  // Overall risk classification for this transaction — worst-case across all instructions.
  //   'safe'      — All instructions target whitelisted programs with safe operations
  //   'caution'   — At least one instruction targets an unknown program (LLM approved)
  //   'dangerous' — At least one instruction is blacklisted or LLM-rejected
  // undefined when Phase 5 safety analysis was not run (Phase 4 fallback).
  //
  // NOTE: Budget/spending data and rejection status are NOT included here.
  // Per locked decision: budget tracking is internal bookkeeping. The Judge only
  // sees per-transaction safety classifications, not spending amounts or rejection reasons.
  riskClassification?: 'safe' | 'caution' | 'dangerous';
}
