// ============================================
// wallet/index.ts — Barrel export for the wallet infrastructure module
// ============================================
// This file re-exports everything from all wallet sub-modules so that
// consumers can import from a single path:
//
//   import { generateSessionWallet, WalletSession, ... } from './wallet';
//
// instead of importing from individual files:
//
//   import { WalletSession } from './wallet/wallet-types';
//   import { generateSessionWallet } from './wallet/wallet';
//
// The barrel export keeps imports clean and makes the wallet module
// feel like a single cohesive package.

// Type definitions: WalletSession (in-memory session), RecoveryEntry (disk persistence)
export * from './wallet-types';

// Configuration: constants (funding amount, tx fee), env var accessors, funder signer
export * from './wallet-config';

// RPC singletons: Solana HTTP client, WebSocket subscriptions, send-and-confirm factory
export * from './wallet-rpc';

// Core lifecycle: generateSessionWallet, fundSessionWallet, reclaimSessionWallet, discardKeypair
export * from './wallet';

// Crash recovery: loadRecoveryEntries, persistSession, removeSession, recoverOrphanedWallets
export * from './wallet-recovery';

// Browser injection: assembles and injects Phantom mock into Playwright context
export * from './wallet-inject';

// Evidence types: structured evidence from wallet signMessage() and transaction signing calls
export * from './wallet-provider-types';

// LLM review bridge: Node.js-side unknown program review via Anthropic.
// Used by the browser IIFE (via context.exposeBinding) when a transaction
// calls a Solana program that's not in the whitelist or blacklist.
export * from './wallet-safety';

// Jupiter swap infrastructure: executeJupiterSwap, sellBackTokens, SwapResult
export * from './wallet-swap';

// Drain detection: balance snapshots, drain comparison, SIWS phishing evidence collection
export * from './wallet-drain';
