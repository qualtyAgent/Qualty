// ============================================
// wallet-inject.ts — Node.js orchestration for injecting the Phantom mock into Playwright
// ============================================
// This module is the bridge between the Node.js wallet infrastructure and the
// browser-side Phantom mock provider. It reads the required source files, assembles
// them with the session keypair config, and injects the combined script into a
// Playwright BrowserContext via context.addInitScript().
//
// HOW IT WORKS:
//   1. At module load time, we read nacl-fast.min.js (vendored tweetnacl) from disk
//      and cache it in memory. This ~32KB file is the same for every session.
//   2. At injection time, we export the session's Ed25519 keypair (seed + publicKey)
//      from the Web Crypto API and serialize it as a JSON config object.
//   3. We concatenate three parts into a single script string:
//        Part 1: const __WALLET_CONFIG__ = { seed, publicKeyBytes, publicKeyBase58 };
//        Part 2: nacl-fast.min.js (defines the global `nacl` object)
//        Part 3: WALLET_PROVIDER_SOURCE IIFE (reads __WALLET_CONFIG__ and nacl)
//   4. The combined string is injected via context.addInitScript({ content: fullScript })
//
// WHY ONE STRING?
//   Playwright's addInitScript runs scripts before any page JavaScript on every
//   navigation. If we made 3 separate addInitScript calls, the execution order would
//   be UNDEFINED (Playwright doesn't guarantee order between multiple init scripts).
//   By concatenating into one string, we guarantee: config -> nacl -> provider IIFE.
//   See: 02-RESEARCH.md Pitfall 2 — Multiple addInitScript Order Not Guaranteed
//
// SECURITY NOTE:
//   The private key seed is embedded in the page context but scoped inside an IIFE
//   (see Step 5) so it's invisible to page JavaScript. Even if a malicious site
//   tried to read __WALLET_CONFIG__, the variable is function-scoped and inaccessible.
//   Additional safety layers:
//   - The wallet holds at most 0.1 SOL (bounded loss)
//   - The keypair is ephemeral (generated fresh each scan, discarded after)
//   - The browser context is isolated (Playwright creates a fresh context per scan)
//   - The browser runs in a network-isolated Docker container (can't reach internal services)
//   - No real user funds are ever at risk

// ============================================
// Imports
// ============================================

// readFileSync: reads files synchronously from disk. We use it once at module load
// time to cache nacl-fast.min.js in memory.
import { readFileSync } from 'fs';
// path: provides utilities for resolving file paths. We use path.resolve() with
// __dirname to find nacl-fast.min.js relative to this file's location on disk.
import path from 'path';
// BrowserContext: Playwright's type for an isolated browser session. We use it to
// call context.addInitScript() which registers a script to run before page JS.
import type { BrowserContext } from 'playwright';

// getHeliusRpcUrl: reads the HELIUS_RPC_URL environment variable and returns
// the Helius Solana RPC endpoint URL. We inject this URL into the browser
// context so that the IIFE can make direct fetch() calls to the Solana RPC
// for signAndSendTransaction (sendTransaction + getSignatureStatuses).
// The browser context makes direct HTTP calls to Helius — no Node.js bridge
// needed. Helius RPC endpoints support CORS for browser requests, so fetch()
// from the Playwright browser context works without cross-origin issues.
//
// getSessionBudgetLamports: reads SESSION_BUDGET_SOL from the environment and
// converts it to lamports. The budget is injected into __WALLET_CONFIG__ so the
// browser-side pre-sign hook can enforce cumulative spending limits without
// needing to call back to Node.js for every transaction.
import { getHeliusRpcUrl, getSessionBudgetLamports } from './wallet-config';
// WALLET_PROVIDER_SOURCE: the complete Phantom mock provider as a JavaScript IIFE
// string. This is the browser-side code that creates window.solana and
// window.phantom.solana. It expects __WALLET_CONFIG__ and nacl to be defined
// in the global scope before it runs.
import { WALLET_PROVIDER_SOURCE } from './wallet-provider';
// reviewUnknownProgram: the Node.js-side LLM review bridge for unknown Solana
// programs. When the browser IIFE encounters a transaction calling a program
// that's not in the whitelist or blacklist, it calls __reviewUnknownProgram__
// (registered via context.exposeBinding below), which routes to this function.
// The function calls Claude Sonnet for a safety review and returns the decision.
import { reviewUnknownProgram } from './wallet-safety';
// WalletSession: our type for an active ephemeral wallet session. Contains the
// signer (KeyPairSigner) with the Ed25519 CryptoKeyPair we need to export.
import type { WalletSession } from './wallet-types';

// ============================================
// Module-level constants (loaded once, cached for all sessions)
// ============================================

// Read the vendored tweetnacl library (nacl-fast.min.js) from disk and cache it
// in memory. This file is ~32KB and provides Ed25519 signing via nacl.sign.detached().
// Using __dirname ensures the path resolves correctly regardless of the working
// directory — it always points to the directory containing this file (wallet/).
// The file is read synchronously at module load time because:
//   1. It only happens once (not per-request)
//   2. It must be available before any injection calls
//   3. Synchronous is simpler and avoids race conditions during startup
const NACL_SOURCE = readFileSync(path.resolve(__dirname, 'nacl-fast.min.js'), 'utf-8');

// ============================================
// injectWalletProvider — Main export
// ============================================
// Assembles the full init script (config + nacl + provider IIFE) and injects it
// into a Playwright BrowserContext. After this call, every page opened in the
// context will have window.solana and window.phantom.solana available before
// any site JavaScript runs.
//
// Parameters:
//   context — The Playwright BrowserContext to inject into. Must be created
//             before calling this function (via getContext() in the orchestrator).
//   session — The funded WalletSession containing the Ed25519 signer.
//             The signer's CryptoKeyPair is exported to get the seed and public key.
//
// Returns: Promise<void> — resolves when the init script is registered.
//          The script hasn't "run" yet — it runs on the first (and every subsequent)
//          page load within this context.
export async function injectWalletProvider(context: BrowserContext, session: WalletSession): Promise<void> {
  // ---- Step 1: Get the 32-byte private key seed from the WalletSession ----
  // session.seedBytes was stored during generateSessionWallet() because @solana/kit's
  // createKeyPairSignerFromBytes() creates CryptoKeys with extractable=false, so we
  // can't re-export the private key via crypto.subtle.exportKey(). The seed is the
  // "secret" from which the full keypair can be reconstructed. In the browser,
  // nacl.sign.keyPair.fromSeed() will use this seed to reconstruct the full 64-byte
  // signing key.
  // We convert to Array.from() because Uint8Array doesn't serialize cleanly to JSON
  // — it becomes { "0": 1, "1": 2, ... } instead of [1, 2, ...].
  const seed = Array.from(session.seedBytes);

  // ---- Step 2: Export the 32-byte public key ----
  // The public key is the Solana "address" in raw bytes. We export it so the browser
  // provider can create PublicKey objects without needing to decode from base58.
  const pubKeyBuffer = await crypto.subtle.exportKey('raw', session.signer.keyPair.publicKey);
  const publicKeyBytes = Array.from(new Uint8Array(pubKeyBuffer));

  // ---- Step 3: Get the base58 address string ----
  // The signer already has the base58-encoded address as a string (e.g.,
  // "7cVfgArUFo5V6TprQPSAjaqME7xcSvWJ6MsMDWxkYKPm"). We pass it through
  // so the browser doesn't need to re-encode the public key bytes to base58.
  const publicKeyBase58 = session.signer.address;

  // ---- Step 3b: Get the Helius RPC URL ----
  // The browser IIFE needs the Solana RPC endpoint URL so that signAndSendTransaction()
  // can broadcast signed transactions via fetch(). The IIFE makes direct HTTP POST
  // requests to the Helius RPC endpoint using the standard Solana JSON-RPC protocol
  // (sendTransaction, getSignatureStatuses). This is injected into __WALLET_CONFIG__
  // alongside the keypair data.
  //
  // WHY INJECT INTO BROWSER CONTEXT?
  // The signing methods run entirely in the browser (IIFE). When signAndSendTransaction()
  // needs to broadcast a transaction, it must make an HTTP call to the Solana RPC.
  // The browser context has no access to Node.js modules or process.env, so we pass
  // the RPC URL through __WALLET_CONFIG__ at injection time. The browser then uses
  // the built-in fetch() API to call Helius directly.
  //
  // Helius RPC endpoints support CORS for browser requests (this is standard for
  // Solana RPC providers that serve dApp frontends), so fetch() from the Playwright
  // browser context works without cross-origin issues.
  const rpcUrl = getHeliusRpcUrl();

  // ---- Step 3c: Get the session budget in lamports ----
  // Phase 5 (Transaction Safety) enforces a cumulative spending cap per session.
  // The budget amount is read from the SESSION_BUDGET_SOL env var (default 0.1 SOL)
  // and converted to lamports. We inject it into __WALLET_CONFIG__ so the browser
  // IIFE's pre-sign hook can enforce budget limits without calling back to Node.js.
  //
  // WHY INJECT (NOT HARDCODE IN IIFE)?
  // The budget is configurable via environment variable. The IIFE is a static
  // JavaScript string — it can't read process.env. By injecting the budget value
  // into __WALLET_CONFIG__ at runtime, operators can change the budget without
  // modifying code.
  const sessionBudgetLamports = getSessionBudgetLamports();

  // ---- Step 4: Build the config JSON string ----
  // This becomes a JavaScript constant definition that the provider IIFE reads.
  // The provider accesses: config.seed, config.publicKeyBytes, config.publicKeyBase58,
  // config.rpcUrl (for signAndSendTransaction RPC calls), and config.sessionBudgetLamports
  // (for cumulative spending cap enforcement in the pre-sign hook).
  const config = JSON.stringify({ seed, publicKeyBytes, publicKeyBase58, rpcUrl, sessionBudgetLamports });

  // ---- Step 5: Assemble the full script (wrapped in IIFE for key isolation) ----
  // We concatenate three parts into a single string. The ORDER MATTERS:
  //
  //   Part 1: Config constant — defines __WALLET_CONFIG__ with the session keypair.
  //           Must come first because the provider IIFE reads it.
  //
  //   Part 2: nacl-fast.min.js — defines the global `nacl` object with Ed25519
  //           signing functions. Must come before the provider because the provider
  //           calls nacl.sign.keyPair.fromSeed() and nacl.sign.detached().
  //
  //   Part 3: WALLET_PROVIDER_SOURCE — the provider IIFE that creates the
  //           PhantomProvider and installs it at window.solana and window.phantom.solana.
  //           Runs last because it depends on both __WALLET_CONFIG__ and nacl.
  //
  //   Part 4: Cleanup — delete self.nacl so the tweetnacl library is inaccessible
  //           to page JavaScript after the provider has used it for key derivation.
  //
  // SECURITY: The entire script is wrapped in an outer IIFE so __WALLET_CONFIG__
  // (which contains the private key seed) is function-scoped and invisible to page
  // JavaScript. Without this wrapper, any script on the visited page could access
  // the seed via the bare identifier __WALLET_CONFIG__. The IIFE doesn't affect
  // window.solana / window.phantom.solana — the provider sets those explicitly
  // on the window object, so they survive the IIFE scope.
  //
  // nacl-fast.min.js uses the UMD pattern and sets self.nacl (= window.nacl) as
  // a side effect regardless of IIFE wrapping. We delete it after the provider
  // has finished key derivation so page JS can't use it either.
  //
  // By putting everything in ONE addInitScript call, we guarantee execution order.
  // Multiple addInitScript calls have UNDEFINED order (Research Pitfall 2).
  const fullScript = [
    '(() => {', // Outer IIFE — scopes __WALLET_CONFIG__ away from page JS
    `const __WALLET_CONFIG__ = ${config};`, // Function-scoped, not global
    NACL_SOURCE, // Sets self.nacl via UMD pattern (global side-effect)
    WALLET_PROVIDER_SOURCE, // Reads __WALLET_CONFIG__ + nacl, sets window.solana
    'delete self.nacl;', // Clean up nacl global — provider is done with it
    '})();', // End outer IIFE
  ].join('\n');

  // ---- Step 6: Register the LLM review bridge via context.exposeBinding ----
  // When the browser IIFE encounters an unknown Solana program during pre-sign
  // analysis, it needs to call an LLM for a safety review. Since the LLM API
  // can only be called from Node.js (requires the Anthropic SDK + API key),
  // we register a binding that bridges browser -> Node.js.
  //
  // context.exposeBinding() creates a function in the browser's global scope
  // (window.__reviewUnknownProgram__) that, when called, routes to the callback
  // function here in Node.js. The callback receives the arguments and returns
  // a result back to the browser.
  //
  // WHY context.exposeBinding (NOT page.exposeFunction)?
  //   - context.exposeBinding persists across ALL pages in the context. Since
  //     addInitScript re-runs on every navigation, the IIFE code that calls
  //     __reviewUnknownProgram__ must be available on EVERY page.
  //   - page.exposeFunction is page-scoped — it would be lost on navigation
  //     and the IIFE would get "function not defined" errors on new pages.
  //   - Per Research Pitfall 6: use context-level APIs for cross-page persistence.
  //
  // CALLBACK SIGNATURE:
  //   context.exposeBinding(name, callback) where callback receives:
  //     (_source, ...args) — _source contains page/frame info (we don't need it)
  //     data: string — the JSON-serialized review request from the browser
  //   Returns: Promise<string> — the JSON-serialized review decision
  //
  // This MUST be registered BEFORE addInitScript. The init script runs on the
  // first page load, and if it tries to call __reviewUnknownProgram__ before
  // the binding is registered, it would fail with "function not defined".
  await context.exposeBinding(
    '__reviewUnknownProgram__',
    async (_source: { frame: unknown; page: unknown }, data: string) => {
      // Delegate to the LLM review bridge in wallet-safety.ts.
      // The function handles all error cases and always returns valid JSON.
      return reviewUnknownProgram(data);
    },
  );

  // ---- Step 7: Inject into the Playwright context ----
  // context.addInitScript() registers a script that runs:
  //   - Before ANY page scripts on EVERY page load and navigation
  //   - In the page's main frame (global scope — window.solana is accessible)
  //   - Even after the browser navigates to a new URL within this context
  //
  // This means the wallet mock is always available, no matter where the
  // Investigator agent navigates. The script effectively "pre-loads" the
  // Phantom wallet before any dApp JavaScript has a chance to run.
  //
  // We pass { content: fullScript } instead of a file path because we've
  // assembled the script dynamically (it includes the session-specific config).
  //
  // NOTE: exposeBinding (Step 6) is registered BEFORE this addInitScript.
  // When addInitScript runs on a page load, the __reviewUnknownProgram__
  // binding is already available in the browser's global scope.
  await context.addInitScript({ content: fullScript });
}
