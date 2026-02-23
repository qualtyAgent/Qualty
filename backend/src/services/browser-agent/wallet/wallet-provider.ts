// ============================================
// wallet-provider.ts — Browser-side Phantom wallet mock (IIFE source string)
// ============================================
// This file exports a single string constant: WALLET_PROVIDER_SOURCE.
// The string contains a complete, self-executing JavaScript IIFE (Immediately
// Invoked Function Expression) that creates a mock Phantom wallet provider
// and installs it in the browser's global scope.
//
// HOW IT WORKS:
// 1. wallet-inject.ts (Plan 02) reads this string at runtime
// 2. It concatenates: config constant + nacl-fast.min.js + this IIFE
// 3. The combined string is injected via Playwright's context.addInitScript()
// 4. The IIFE runs before any page scripts, creating window.solana and
//    window.phantom.solana so that dApps detect "Phantom" is installed
//
// IMPORTANT: This file does NOT run in Node.js. It exports a JS source string
// that runs inside Playwright's browser context. The TypeScript compiler sees
// this as a simple `export const` string declaration. The actual IIFE content
// executes in the browser where npm modules are unavailable — everything it
// needs (base58, EventEmitter, PublicKey, SIWS parser) is inlined.
//
// DEPENDENCIES (injected before this script in the concatenated string):
//   - __WALLET_CONFIG__: { seed: number[], publicKeyBytes: number[], publicKeyBase58: string, rpcUrl: string }
//     Defined as a global constant by wallet-inject.ts
//   - nacl: Global set by nacl-fast.min.js (tweetnacl 1.0.2)
//     Provides nacl.sign.keyPair.fromSeed() and nacl.sign.detached()
//
// WHAT IT CREATES IN THE BROWSER:
//   - window.solana — PhantomProvider instance (legacy detection)
//   - window.phantom.solana — Same instance (modern Phantom detection)
//   - Wallet Standard register-wallet CustomEvent (wallet-adapter detection)
//   - window.__WALLET_EVIDENCE__ — Array of SignMessageEvidence + TransactionSignEvidence objects
//
// See: wallet-provider-types.ts for the SignMessageEvidence and TransactionSignEvidence type definitions
// See: 02-RESEARCH.md for the architecture patterns and verified code examples
// See: 04-RESEARCH.md for transaction signing patterns and Phantom API fidelity

/**
 * The complete browser-side Phantom wallet mock as a JavaScript IIFE string.
 *
 * This string is read by wallet-inject.ts and concatenated with nacl-fast.min.js
 * and a __WALLET_CONFIG__ constant before being injected into the Playwright
 * browser context via context.addInitScript({ content: fullScript }).
 *
 * The IIFE implements:
 * - PublicKey class (toBase58, toString, toBytes, toJSON, equals)
 * - EventEmitter (on, off, emit for connect/disconnect/accountChanged events)
 * - PhantomProvider (connect, disconnect, signMessage, signTransaction,
 *   signAndSendTransaction, signAllTransactions, request)
 * - SIWS message parsing with domain mismatch detection
 * - Transaction signing (legacy + V0) with Ed25519 via tweetnacl
 * - Transaction broadcasting via Helius RPC (sendTransaction + confirmation polling)
 * - Pre-sign hook placeholder for Phase 5 safety logic
 * - Phantom-compatible error codes (4100, -32003, -32603)
 * - Evidence logging to window.__WALLET_EVIDENCE__ (SignMessage + TransactionSign)
 * - Wallet Standard registration (register-wallet + app-ready events)
 * - Installation at window.solana and window.phantom.solana
 */

// Phantom's purple ghost icon as a minimal base64-encoded SVG.
// Extracted here to keep the inline object literal under the line-length limit.
const PHANTOM_ICON_BASE64 =
  'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIH' +
  'dpZHRoPSIzMiIgaGVpZ2h0PSIzMiIgdmlld0JveD0iMCAwIDMyIDMyIj48cmVjdCB3aWR0aD0iMzIi' +
  'IGhlaWdodD0iMzIiIHJ4PSI4IiBmaWxsPSIjQUIxM0YwIi8+PHRleHQgeD0iMTYiIHk9IjIxIiBmb2' +
  '50LXNpemU9IjE4IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmaWxsPSJ3aGl0ZSI+UDwvdGV4dD48L3N2Zz4=';

export const WALLET_PROVIDER_SOURCE = `(function() {
  'use strict';

  // ============================================
  // Section J: Protocol check wrapper
  // ============================================
  // Playwright's addInitScript runs on EVERY page load, including intermediate
  // navigations to about:blank, chrome://, data: URIs, etc. These non-HTTP pages
  // don't need (and might break with) our wallet provider. We bail out early
  // for anything that isn't a real web page.
  // See: Research Pitfall 7 — Init Script Throws Silently on Non-HTTPS Pages
  if (window.location.protocol !== 'http:' && window.location.protocol !== 'https:') return;

  // Wrap the entire IIFE body in try-catch so that one error doesn't silently
  // break the wallet provider. If something goes wrong, we log it clearly
  // so developers can diagnose the issue.
  try {

  // ============================================
  // Section A: Config consumption
  // ============================================
  // __WALLET_CONFIG__ is a global constant defined by wallet-inject.ts.
  // It's prepended to the concatenated script as:
  //   const __WALLET_CONFIG__ = { seed: [...], publicKeyBytes: [...], publicKeyBase58: "..." };
  // This gives us the 32-byte Ed25519 seed to reconstruct the signing keypair,
  // plus the public key in both raw bytes and base58 formats.
  var config = __WALLET_CONFIG__;

  // Before doing anything, verify that the nacl library is available.
  // nacl-fast.min.js (tweetnacl 1.0.2) should have been loaded before this
  // script in the concatenated string. It assigns to self.nacl in a browser context.
  // If it's missing, nothing else will work — we can't sign messages without it.
  if (typeof nacl === 'undefined') {
    console.error(
      '[Phantom Mock] FATAL: nacl (tweetnacl) is not defined. ' +
      'nacl-fast.min.js must be loaded before the provider script.',
    );
    return;
  }

  // Reconstruct the full Ed25519 keypair from the 32-byte seed.
  // nacl.sign.keyPair.fromSeed() takes a 32-byte seed (Uint8Array) and returns:
  //   { publicKey: Uint8Array(32), secretKey: Uint8Array(64) }
  // The 64-byte secretKey is seed + publicKey concatenated. We need the full
  // 64-byte secretKey for nacl.sign.detached() calls later.
  // See: Research Pitfall 1 — Seed vs SecretKey Mismatch
  var seedBytes = new Uint8Array(config.seed);
  var keyPair = nacl.sign.keyPair.fromSeed(seedBytes);

  // ============================================
  // Section A2: Session budget initialization
  // ============================================
  // Track cumulative SOL spending across all transactions in this session.
  // Uses window.__WALLET_BUDGET__ to persist across page navigations.
  // (addInitScript re-runs the IIFE on every navigation, so closure
  // variables would be reset — window-stored state survives.)
  // Per locked decision: cumulative session budget, NOT per-transaction.
  if (!window.__WALLET_BUDGET__) {
    window.__WALLET_BUDGET__ = {
      spentLamports: 0,
      budgetLamports: config.sessionBudgetLamports
    };
  }

  // ============================================
  // Section B: Base58 encoder
  // ============================================
  // Solana addresses are base58-encoded 32-byte public keys. We need a base58
  // encoder for PublicKey.toBase58(). Since we can't import npm packages in the
  // browser init script, we inline a minimal encoder (~25 lines).
  //
  // Base58 uses an alphabet that excludes confusing characters (0, O, I, l).
  // The Solana/Bitcoin alphabet is: 123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz
  //
  // Algorithm overview:
  //   1. Treat the input bytes as a big number in base-256
  //   2. Repeatedly divide by 58 to extract base-58 digits
  //   3. Map each digit to the alphabet character
  //   4. Prepend '1' for each leading zero byte (base58 convention)
  var BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

  function base58Encode(bytes) {
    // digits[] holds the intermediate base-58 representation.
    // We start with [0] and build up by processing each byte.
    var digits = [0];

    // For each byte in the input, multiply the existing digits by 256
    // (because we're shifting the big number left by one byte) and add
    // the new byte value. Then convert to base-58 by repeated mod 58.
    for (var i = 0; i < bytes.length; i++) {
      var carry = bytes[i];
      for (var j = 0; j < digits.length; j++) {
        // Multiply current digit by 256 and add the carry
        carry += digits[j] << 8; // same as digits[j] * 256
        // The new digit is carry mod 58
        digits[j] = carry % 58;
        // The remaining carry propagates to the next digit
        carry = (carry / 58) | 0; // integer division (floor)
      }
      // If there's still carry left, add new digits
      while (carry > 0) {
        digits.push(carry % 58);
        carry = (carry / 58) | 0;
      }
    }

    // Build the result string
    var result = '';

    // Leading zeros in the byte array map to '1' characters in base58.
    // This preserves the "length" of the encoded value. For example,
    // a 32-byte public key that starts with 0x00 gets a leading '1'.
    for (var i = 0; i < bytes.length && bytes[i] === 0; i++) {
      result += BASE58_ALPHABET[0]; // '1'
    }

    // The digits array is in reverse order (least significant first),
    // so we iterate backwards to get the correct order.
    for (var i = digits.length - 1; i >= 0; i--) {
      result += BASE58_ALPHABET[digits[i]];
    }

    return result;
  }

  // ============================================
  // Section C: PublicKey class
  // ============================================
  // Phantom exposes publicKey as a PublicKey object with several methods.
  // Sites call publicKey.toBase58() for display, publicKey.toBytes() for
  // transaction building, and publicKey.toString() for logging.
  // See: Research Pitfall 5 — Missing PublicKey Object Methods
  //
  // We implement only the methods that real dApps actually call:
  //   toBytes()  — raw 32-byte Uint8Array
  //   toBase58() — base58 string (cached after first call)
  //   toString() — same as toBase58()
  //   toJSON()   — same as toBase58() (for JSON.stringify)
  //   equals()   — byte-by-byte comparison
  function PublicKey(bytes) {
    // Store a copy of the 32-byte public key
    this._bytes = new Uint8Array(bytes);
    // Cache the base58 string after first computation (avoid re-encoding)
    this._base58 = null;
  }

  // Return the raw 32-byte public key as a Uint8Array
  PublicKey.prototype.toBytes = function() {
    return this._bytes;
  };

  // Alias used by many web3 integrations expecting @solana/web3.js PublicKey.
  // In browser contexts Uint8Array is accepted anywhere Buffer would be used.
  PublicKey.prototype.toBuffer = function() {
    return this.toBytes();
  };

  // Return the base58-encoded public key string (e.g., "7cVfgArUFo5V6T...")
  // Caches the result so repeated calls don't re-encode.
  PublicKey.prototype.toBase58 = function() {
    if (!this._base58) {
      this._base58 = base58Encode(this._bytes);
    }
    return this._base58;
  };

  // toString() delegates to toBase58() — when you do String(publicKey) or
  // template literals like \\\`address: \\\${publicKey}\\\`, you get the base58 string.
  PublicKey.prototype.toString = function() {
    return this.toBase58();
  };

  // toJSON() delegates to toBase58() — when you JSON.stringify an object
  // containing a PublicKey, it serializes as the base58 string.
  PublicKey.prototype.toJSON = function() {
    return this.toBase58();
  };

  // equals() compares two PublicKey instances byte-by-byte.
  // Returns true if both represent the same 32-byte key.
  PublicKey.prototype.equals = function(other) {
    // Get the bytes from the other PublicKey (handle both PublicKey objects
    // and raw Uint8Arrays for flexibility)
    var otherBytes = other && typeof other.toBytes === 'function'
      ? other.toBytes()
      : other;

    // If the other value is null/undefined or wrong length, not equal
    if (!otherBytes || this._bytes.length !== otherBytes.length) return false;

    // Compare each byte
    for (var i = 0; i < this._bytes.length; i++) {
      if (this._bytes[i] !== otherBytes[i]) return false;
    }
    return true;
  };

  // ============================================
  // Section D: EventEmitter class
  // ============================================
  // Phantom's wallet adapter expects to register event listeners for
  // 'connect', 'disconnect', and 'accountChanged' events. We implement
  // a minimal EventEmitter with on(), off(), and emit() methods.
  //
  // on(event, fn)  — register a listener
  // off(event, fn) — remove a listener
  // emit(event, ...args) — call all listeners for an event
  //
  // emit() is internal only — it's called by the provider methods
  // (connect, disconnect) but not exposed to dApp code.
  function EventEmitter() {
    // Map of event name -> array of listener functions
    // Example: { 'connect': [fn1, fn2], 'disconnect': [fn3] }
    this._listeners = {};
  }

  // Register a listener function for an event.
  // Multiple listeners can be registered for the same event.
  // Returns nothing (Phantom's API doesn't return an unsubscribe function from on()).
  EventEmitter.prototype.on = function(event, fn) {
    // Create the array for this event if it doesn't exist yet, then push
    (this._listeners[event] = this._listeners[event] || []).push(fn);
  };

  // Remove a specific listener function from an event.
  // Uses strict equality (===) to find the exact function reference.
  EventEmitter.prototype.off = function(event, fn) {
    var listeners = this._listeners[event];
    if (!listeners) return;
    // Filter out the function, keeping all other listeners
    this._listeners[event] = listeners.filter(function(f) { return f !== fn; });
  };

  // Call all registered listeners for an event with the given arguments.
  // Each listener is wrapped in try-catch so that one failing listener
  // doesn't prevent other listeners from being called.
  EventEmitter.prototype.emit = function(event) {
    var listeners = this._listeners[event];
    if (!listeners) return;
    // Collect the arguments after 'event' to pass to each listener
    var args = Array.prototype.slice.call(arguments, 1);
    listeners.forEach(function(fn) {
      try {
        fn.apply(null, args);
      } catch (err) {
        // Log the error but don't let it break other listeners
        console.error('[Phantom Mock] EventEmitter listener error for "' + event + '":', err);
      }
    });
  };

  // ============================================
  // Section F: SIWS parser
  // ============================================
  // SIWS (Sign In With Solana) is a standardized message format for
  // wallet authentication, modeled after EIP-4361 (Sign In With Ethereum).
  //
  // Format: "{domain} wants you to sign in with your Solana account:\\n{address}\\n..."
  //
  // We parse SIWS messages to extract the domain, which we then compare
  // to the current page's hostname. A mismatch is a phishing signal:
  // the site is claiming to be a different domain than it actually is.
  //
  // See: 02-RESEARCH.md Pattern 4 — SIWS Message Parsing
  function parseSIWS(messageText) {
    // The regex captures:
    //   Group 1: the domain (everything before " wants you to sign in")
    //   Group 2: the Solana address (32-44 base58 characters)
    var match = messageText.match(
      /^(.+) wants you to sign in with your Solana account:\\n([1-9A-HJ-NP-Za-km-z]{32,44})/
    );
    // If the message doesn't match the SIWS format, return null
    if (!match) return null;

    return {
      domain: match[1],   // The domain requesting sign-in (e.g., "example.com")
      address: match[2],  // The Solana address in the message
      isSIWS: true        // Confirmed SIWS format
    };
  }

  // ============================================
  // Helper: Convert bytes to hex string
  // ============================================
  // Used for encoding message bytes and signatures as hex strings
  // in the evidence log. Hex is a safe, unambiguous encoding for
  // arbitrary binary data.
  function toHex(bytes) {
    var hex = '';
    for (var i = 0; i < bytes.length; i++) {
      // Convert each byte to a 2-digit hex string, padding with leading zero
      var b = bytes[i].toString(16);
      hex += b.length === 1 ? '0' + b : b;
    }
    return hex;
  }

  // ============================================
  // Section E: PhantomProvider class (extends EventEmitter)
  // ============================================
  // This is the core mock wallet provider. It implements the Phantom wallet
  // interface that Solana dApps expect to find at window.solana and
  // window.phantom.solana.
  //
  // The provider starts in a "disconnected" state: isConnected=false,
  // publicKey=null. When a site calls connect(), the provider simulates
  // a brief delay (100-500ms, as if a user is approving a popup), then
  // exposes the public key and fires the 'connect' event.
  //
  // signMessage() uses nacl.sign.detached() with the session keypair
  // to produce valid Ed25519 signatures. Every signed message is logged
  // as structured evidence to window.__WALLET_EVIDENCE__ for later
  // analysis by the Judge agent.
  function PhantomProvider() {
    // Call the parent EventEmitter constructor to set up this._listeners
    EventEmitter.call(this);

    // isPhantom is the primary detection flag. Sites check:
    //   window.phantom?.solana?.isPhantom
    // or:
    //   window.solana?.isPhantom
    // Must be true for sites to recognize this as Phantom.
    this.isPhantom = true;

    // Connection state — starts disconnected. Set to true by connect().
    this.isConnected = false;
    // Alias used by some dApps/wallet adapters.
    this.connected = false;

    // The public key exposed to dApps — null until connected.
    // After connect(), this becomes the PublicKey instance.
    this.publicKey = null;
    // Base58 alias used by some integrations.
    this.selectedAddress = null;

    // Internal public key — created immediately from config but not exposed
    // until connect() is called. This simulates the Phantom behavior where
    // the wallet "knows" the key but doesn't share it until the user approves.
    this._publicKey = new PublicKey(new Uint8Array(config.publicKeyBytes));
  }

  // Set up prototype chain: PhantomProvider extends EventEmitter
  // This means PhantomProvider instances have on(), off(), and emit() methods.
  PhantomProvider.prototype = Object.create(EventEmitter.prototype);
  PhantomProvider.prototype.constructor = PhantomProvider;

  // ---- connect(opts?) ----
  // Simulates the user approving a connection request in the Phantom popup.
  // Returns Promise<{ publicKey: PublicKey }>.
  //
  // If already connected, resolves immediately (no delay).
  // If opts.onlyIfTrusted is true, still connects — simulating a "trusted"
  // returning wallet that auto-approves for known sites.
  //
  // After connecting:
  //   - isConnected = true
  //   - publicKey = the session's PublicKey
  //   - Emits 'connect' event with the publicKey
  //
  // See: Research — Phantom connect() Return Value
  PhantomProvider.prototype.connect = function(opts) {
    var self = this;

    return new Promise(function(resolve) {
      // If already connected, resolve immediately with the existing public key
      if (self.isConnected) {
        resolve({ publicKey: self.publicKey });
        return;
      }

      // Simulate a delay (100-500ms) to mimic the user approving in a popup.
      // This makes the mock more realistic — real Phantom has network + UI delay.
      // Math.random() * 400 gives 0-400, plus 100 gives 100-500ms range.
      var delay = Math.floor(Math.random() * 400) + 100;

      setTimeout(function() {
        // Update the connection state
        self.isConnected = true;
        self.connected = true;
        self.publicKey = self._publicKey;
        self.selectedAddress = self._publicKey.toBase58();

        // Fire the 'connect' event so wallet-adapter listeners know we're connected
        self.emit('connect', self.publicKey);
        // Many apps rely on accountChanged to finalize local wallet state.
        self.emit('accountChanged', self.publicKey);

        // Resolve with the same shape Phantom returns: { publicKey: PublicKey }
        resolve({ publicKey: self.publicKey });
      }, delay);
    });
  };

  // ---- disconnect() ----
  // Disconnects the wallet. Clears the public key and fires 'disconnect'.
  // Returns a Promise that resolves immediately.
  //
  // After disconnecting, sites must call connect() again to re-establish
  // the connection. This matches real Phantom behavior.
  PhantomProvider.prototype.disconnect = function() {
    var self = this;

    return new Promise(function(resolve) {
      // Clear connection state
      self.isConnected = false;
      self.connected = false;
      self.publicKey = null;
      self.selectedAddress = null;

      // Fire the 'disconnect' event
      self.emit('disconnect');
      self.emit('accountChanged', null);

      resolve();
    });
  };

  // ---- signMessage(message) ----
  // Signs a Uint8Array message with the session's Ed25519 keypair.
  // Returns Promise<{ signature: Uint8Array }>.
  //
  // The signature is produced by nacl.sign.detached() which creates a
  // standard 64-byte Ed25519 detached signature (signature only, not
  // the combined signature+message that nacl.sign() returns).
  //
  // Every call also logs structured evidence to window.__WALLET_EVIDENCE__
  // including SIWS domain mismatch detection. The evidence is consumed
  // by the Judge agent in Phase 8 to assess larp signals.
  //
  // See: Research — Ed25519 Detached Signature
  // See: Research Pitfall 4 — Phantom's signMessage Returns Object, Not Raw Bytes
  PhantomProvider.prototype.signMessage = function(message) {
    var self = this;

    return new Promise(function(resolve, reject) {
      // Must be connected before signing — reject with a clear error
      if (!self.isConnected) {
        reject(new Error('Wallet not connected'));
        return;
      }

      // ---- Section G: Evidence logging ----

      // Sign the message with the Ed25519 keypair using tweetnacl.
      // nacl.sign.detached(message, secretKey) returns a 64-byte Uint8Array signature.
      // We use keyPair.secretKey (64 bytes = seed + publicKey) NOT the raw 32-byte seed.
      // See: Research Pitfall 1 — Seed vs SecretKey Mismatch
      var sig = nacl.sign.detached(message, keyPair.secretKey);

      // Decode the message bytes to a UTF-8 string for evidence logging.
      // Most messages are human-readable text (SIWS prompts, terms, etc.).
      var messageText = new TextDecoder().decode(message);

      // Convert message bytes to a hex string for exact byte preservation.
      var messageHex = toHex(message);

      // Check if this is a SIWS (Sign In With Solana) message and extract the domain.
      var siws = parseSIWS(messageText);

      // Get the current page's actual hostname for domain comparison.
      var currentPageDomain = window.location.hostname;

      // Detect SIWS domain mismatch: if the message claims to be from one domain
      // but we're actually on a different domain, that's a phishing signal.
      var domainMismatch = siws !== null && siws.domain !== currentPageDomain;

      // Build the evidence object matching the SignMessageEvidence interface shape.
      // See: wallet-provider-types.ts for the full type definition.
      var evidence = {
        messageText: messageText,
        messageHex: messageHex,
        isSIWS: siws !== null,
        domain: siws ? siws.domain : null,
        currentPageDomain: currentPageDomain,
        domainMismatch: domainMismatch,
        timestamp: new Date().toISOString(),
        signature: toHex(sig)
      };

      // Store evidence in a global array so Node.js can read it later via
      // page.evaluate(() => window.__WALLET_EVIDENCE__).
      // Create the array if it doesn't exist yet (first signMessage call).
      if (!window.__WALLET_EVIDENCE__) {
        window.__WALLET_EVIDENCE__ = [];
      }
      window.__WALLET_EVIDENCE__.push(evidence);

      // If SIWS domain mismatch detected, log a warning. The mock still signs
      // the message (per locked decision: investigation continues), but the
      // mismatch is flagged as evidence for the Judge to evaluate.
      if (domainMismatch) {
        console.warn(
          '[Phantom Mock] SIWS domain mismatch detected: message claims "' +
          siws.domain + '" but page is "' + currentPageDomain + '"'
        );
      }

      // Return the signature in Phantom's expected format: { signature: Uint8Array }
      // NOT a raw Uint8Array — the wallet adapter destructures this object.
      resolve({ signature: new Uint8Array(sig) });
    });
  };

  // ============================================
  // Section K: Transaction signing infrastructure
  // ============================================
  // The following helpers support signTransaction, signAndSendTransaction,
  // and signAllTransactions. These methods enable the mock wallet to sign
  // and submit real Solana transactions when dApps request it.
  //
  // The architecture mirrors Phase 2's signMessage: all signing happens
  // in the browser IIFE using the already-injected tweetnacl keypair.
  // For signAndSendTransaction, the browser also broadcasts via fetch()
  // to the Helius RPC endpoint (URL injected via __WALLET_CONFIG__.rpcUrl).
  //
  // Key design decisions (from 04-CONTEXT.md):
  //   - Support both legacy Transaction AND VersionedTransaction (V0)
  //   - Phase 4 always auto-approves (no rejection). Phase 5 adds safety logic
  //   - Phantom-compatible error codes: 4100, -32003, -32603
  //   - signAllTransactions is all-or-nothing (fails entire batch if any tx fails)
  //   - signAndSendTransaction returns { signature, publicKey } matching Phantom
  //   - Pre-sign hook placeholder for Phase 5 to replace with real safety logic

  // ============================================
  // Helper: Phantom-compatible error constructor
  // ============================================
  // Creates an Error object with a numeric .code property matching Phantom's
  // error format. DApps that handle Phantom errors check error.code to
  // determine what went wrong:
  //
  //   4001 — User rejected the request (Phase 5 will use this for safety rejections)
  //   4100 — Unauthorized / wallet not connected
  //   -32003 — Transaction rejected (invalid transaction format, missing fields)
  //   -32603 — Internal error (signing failure, RPC failure, confirmation timeout)
  //
  // See: https://docs.phantom.com/solana/errors
  function createPhantomError(code, message) {
    // Create a standard Error object so it has a stack trace
    var err = new Error(message);
    // Add the numeric code property that Phantom-aware dApps check
    err.code = code;
    return err;
  }

  // ============================================
  // Helper: Transaction type detection
  // ============================================
  // Determines whether a transaction object is a VersionedTransaction (V0)
  // or a legacy Transaction. The two types have different APIs:
  //
  //   Legacy Transaction:
  //     - tx.serializeMessage() returns Buffer (the signable message bytes)
  //     - tx.signatures is an array of { publicKey, signature } pairs
  //     - No .version property
  //
  //   VersionedTransaction (V0):
  //     - tx.message.serialize() returns Uint8Array (the signable message bytes)
  //     - tx.signatures is a Uint8Array[] (plain byte arrays, indexed by signer position)
  //     - tx.version is a number (0 for V0)
  //
  // Modern Solana dApps (Jupiter, Raydium, etc.) increasingly use V0 transactions
  // because they support address lookup tables for more compact encoding.
  // Our mock must handle both types correctly.
  function isVersionedTransaction(tx) {
    // VersionedTransaction has a numeric 'version' property and its message
    // has a serialize() method. Legacy Transaction has neither.
    return tx && tx.version !== undefined && typeof tx.message !== 'undefined'
      && typeof tx.message.serialize === 'function';
  }

  // ============================================
  // Helper: Byte-by-byte comparison
  // ============================================
  // Compares two Uint8Arrays byte-by-byte. Returns true if they contain
  // exactly the same bytes in the same order. Used by signature attachment
  // helpers to find our public key in the transaction's signer list.
  function bytesEqual(a, b) {
    // Different lengths can't be equal
    if (a.length !== b.length) return false;
    // Compare each byte
    for (var i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  // ============================================
  // Helper: Uint8Array to base64 string
  // ============================================
  // Converts a Uint8Array to a base64-encoded string. Used by
  // signAndSendTransaction to encode the serialized transaction bytes
  // for the Solana RPC sendTransaction method (which accepts base64).
  //
  // We use a character-by-character loop instead of
  // String.fromCharCode.apply(null, bytes) to avoid hitting JavaScript's
  // maximum call stack size on large transactions (~1232 bytes max for
  // Solana, but safer to handle any size).
  // See: 04-RESEARCH.md Pitfall 4 — Large Transactions and btoa() Limitations
  function uint8ToBase64(bytes) {
    // Build a "binary string" where each character's char code is one byte.
    // This is the format btoa() expects.
    var binary = '';
    for (var i = 0; i < bytes.length; i++) {
      // String.fromCharCode(byte) creates a single character with that byte value.
      // For byte 65 -> 'A', byte 0 -> '\\0', byte 255 -> '\\xff', etc.
      binary += String.fromCharCode(bytes[i]);
    }
    // btoa() converts the binary string to base64.
    // This is a standard browser API available in all Playwright-supported browsers.
    return btoa(binary);
  }

  // ============================================
  // Section M: Transaction safety constants
  // ============================================
  // Whitelisted Solana program IDs — transactions calling ONLY these programs
  // are auto-approved (within budget) without LLM review.
  // These are the most common, well-audited programs on Solana. Any other
  // program ID triggers an async LLM review for safety.
  // Source: https://solana.com/docs/core/programs, SPL docs, Jupiter docs
  var WHITELISTED_PROGRAMS = {
    '11111111111111111111111111111111': 'System Program',
    'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA': 'Token Program',
    'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb': 'Token-2022',
    'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL': 'Associated Token Account',
    'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4': 'Jupiter v6',
    'ComputeBudget111111111111111111111111111111': 'Compute Budget'
  };

  // Known program IDs stored as string constants for blacklist checks.
  // Blacklisted instructions are checked per-program because the discriminator
  // layout differs between programs (1-byte enum for SPL Token, 4-byte LE u32
  // for System Program).
  var SYSTEM_PROGRAM_ID = '11111111111111111111111111111111';
  var TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
  var TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

  // ============================================
  // Section N: Solana transaction binary parser
  // ============================================
  // Pure-JS parser that extracts instructions from serialized Solana
  // transaction message bytes. Handles both legacy and V0 (versioned)
  // message formats. No npm dependencies — the binary format is stable
  // (Solana's #[frozen_abi] guarantees backward compatibility).
  //
  // Binary format overview:
  //   Legacy:  [3-byte header] [compact-u16 numKeys] [32B keys...]
  //            [32B blockhash] [compact-u16 numIx] [instructions...]
  //   V0:      [0x80 prefix] [3-byte header] [keys...] [blockhash]
  //            [instructions...] [address table lookups...]
  //
  // See: https://solana.com/docs/core/transactions

  // ---- compact-u16 decoder ----
  // Solana uses a variable-length integer encoding called "compact-u16"
  // (also known as "short_vec") for counts in the binary format. It encodes
  // values 0-127 in 1 byte, 128-16383 in 2 bytes, and larger values in 3 bytes.
  //
  // Each byte uses the lower 7 bits for data and the high bit (0x80) as a
  // "continuation" flag: if set, more bytes follow. This is similar to LEB128
  // encoding but capped at 3 bytes (max value 2^21 - 1).
  //
  // Returns: { value: number, size: number } — the decoded integer and how
  // many bytes were consumed from the input.
  function readCompactU16(bytes, offset) {
    var val = 0;    // Accumulated decoded value
    var shift = 0;  // Bit position for next 7-bit chunk
    var pos = offset;
    while (true) {
      var b = bytes[pos++];
      // Extract lower 7 bits and place them at the correct bit position
      val |= (b & 0x7F) << shift;
      // If the high bit is NOT set, this is the last byte
      if ((b & 0x80) === 0) break;
      // Move to the next 7-bit chunk
      shift += 7;
    }
    return { value: val, size: pos - offset };
  }

  // ---- Main transaction message parser ----
  // Parses the message portion of a serialized Solana transaction.
  // The input should be the raw message bytes (NOT the full transaction
  // with signature prefix — use tx.serializeMessage() or tx.message.serialize()).
  //
  // Returns: {
  //   accountKeys: Uint8Array[] — array of 32-byte public keys referenced by the tx
  //   instructions: Array<{
  //     programIdIndex: number — index into accountKeys for the program
  //     programId: string — base58-encoded program ID
  //     accounts: number[] — indexes into accountKeys for instruction accounts
  //     data: Uint8Array — raw instruction data bytes
  //   }>
  //   isVersioned: boolean — true if this is a V0 message
  // }
  function parseTransactionMessage(messageBytes) {
    var offset = 0;

    // ---- Detect V0 vs Legacy ----
    // V0 messages have bit 7 set on the first byte (0x80 | version).
    // For version 0, the first byte is 0x80 (128). Legacy messages start
    // with the header byte (numRequiredSignatures) which is always < 128.
    var isVersioned = (messageBytes[0] & 0x80) !== 0;
    if (isVersioned) {
      // Skip the version prefix byte — the rest of the format is the same
      // as legacy (header + keys + blockhash + instructions), followed by
      // address table lookups (which we don't need for safety analysis).
      offset++;
    }

    // ---- Read 3-byte header ----
    // Byte 1: numRequiredSignatures — how many signers the tx needs
    // Byte 2: numReadonlySignedAccounts — how many of those signers are read-only
    // Byte 3: numReadonlyUnsignedAccounts — how many non-signer accounts are read-only
    // We don't need these for instruction decoding, but we must skip them.
    offset += 3; // Skip all 3 header bytes

    // ---- Read account keys ----
    // A compact-u16 count followed by that many 32-byte public keys.
    // These keys are referenced by index in the compiled instructions.
    var numKeys = readCompactU16(messageBytes, offset);
    offset += numKeys.size;
    var accountKeys = [];
    for (var i = 0; i < numKeys.value; i++) {
      // Slice out each 32-byte public key
      accountKeys.push(messageBytes.slice(offset, offset + 32));
      offset += 32;
    }

    // ---- Skip recent blockhash (32 bytes) ----
    // The blockhash prevents replay attacks. We don't need it for safety analysis.
    offset += 32;

    // ---- Read compiled instructions ----
    // Each compiled instruction contains:
    //   1. programIdIndex (1 byte) — index into accountKeys for the program
    //   2. numAccountIndexes (compact-u16) — how many account keys this ix uses
    //   3. accountIndexes (1 byte each) — indexes into accountKeys
    //   4. dataLength (compact-u16) — length of the instruction data
    //   5. data bytes — the raw instruction payload
    var numIx = readCompactU16(messageBytes, offset);
    offset += numIx.size;
    var instructions = [];
    for (var i = 0; i < numIx.value; i++) {
      // Read the program ID index (1 byte) — tells us which program to call
      var programIdIndex = messageBytes[offset++];

      // Read the account indexes for this instruction
      var numAccounts = readCompactU16(messageBytes, offset);
      offset += numAccounts.size;
      // Convert the account index bytes to a plain JS array
      var accounts = Array.from(messageBytes.slice(offset, offset + numAccounts.value));
      offset += numAccounts.value;

      // Read the instruction data (the opaque payload for the program)
      var dataLen = readCompactU16(messageBytes, offset);
      offset += dataLen.size;
      var data = messageBytes.slice(offset, offset + dataLen.value);
      offset += dataLen.value;

      // Encode the program's public key as base58 for human-readable comparison.
      // We use the same base58Encode() function from Section B.
      instructions.push({
        programIdIndex: programIdIndex,
        programId: base58Encode(accountKeys[programIdIndex]),
        accounts: accounts,
        data: data
      });
    }

    return { accountKeys: accountKeys, instructions: instructions, isVersioned: isVersioned };
  }

  // ============================================
  // Section O: Blacklist checker (drainer detection)
  // ============================================
  // Checks whether a specific instruction is on the hard blacklist.
  // Blacklisted instructions are ALWAYS rejected — no LLM override, no budget
  // exception. These represent direct drainer attack vectors that should never
  // appear in legitimate investigation interactions.
  //
  // The blacklist focuses on instructions that transfer ownership or delegate
  // authority over accounts — the two primary drainer techniques:
  //   1. SetAuthority: changes who owns/controls a token account
  //   2. Assign: changes which program owns a system account
  //   3. Approve: delegates spending rights to another account
  //
  // Source: https://docs.rs/spl-token/latest/spl_token/instruction/enum.TokenInstruction.html
  // Source: https://github.com/solana-labs/solana/blob/master/sdk/program/src/system_instruction.rs

  // ---- isBlacklisted(programId, instructionData) ----
  // Returns true if the instruction matches a known drainer pattern.
  // Parameters:
  //   programId — base58-encoded program ID string
  //   instructionData — raw instruction data bytes (Uint8Array)
  function isBlacklisted(programId, instructionData) {
    // ---- SPL Token / Token-2022 blacklisted instructions ----
    // Both programs share the same instruction layout: the first byte of
    // instruction data is a u8 enum discriminator. The enum values are
    // #[frozen_abi] and will never change.
    if (programId === TOKEN_PROGRAM_ID || programId === TOKEN_2022_PROGRAM_ID) {
      // Need at least 1 byte for the discriminator
      if (instructionData.length === 0) return false;
      var disc = instructionData[0];
      // SetAuthority (6): transfers account ownership — critical drainer signal.
      // An attacker who becomes the authority can drain all tokens from the account.
      if (disc === 6) return true;
      // Approve (4): delegates spending authority to another account.
      // An attacker with approval can transfer tokens without further signatures.
      if (disc === 4) return true;
      // ApproveChecked (13): same as Approve but includes a decimals check.
      // Still just as dangerous — delegates spending rights to another account.
      if (disc === 13) return true;
    }

    // ---- System Program blacklisted instructions ----
    // System Program uses a 4-byte little-endian u32 discriminator (unlike
    // SPL Token's single-byte enum). We need to read all 4 bytes.
    if (programId === SYSTEM_PROGRAM_ID) {
      // Need at least 4 bytes for the discriminator
      if (instructionData.length < 4) return false;
      // Read 4-byte LE u32 discriminator
      var disc = instructionData[0] | (instructionData[1] << 8) |
                 (instructionData[2] << 16) | (instructionData[3] << 24);
      // Assign (1): changes the program that owns an account.
      // A drainer can reassign a user's account to a malicious program,
      // which then has full control over the account's data and lamports.
      if (disc === 1) return true;
    }

    return false;
  }

  // ---- getBlacklistReason(programId, instructionData) ----
  // Returns a human-readable string explaining WHY the instruction is blacklisted.
  // Called only when isBlacklisted() returns true, to provide context in the
  // rejection message that the Investigator agent sees.
  function getBlacklistReason(programId, instructionData) {
    if (programId === TOKEN_PROGRAM_ID || programId === TOKEN_2022_PROGRAM_ID) {
      if (instructionData.length > 0) {
        var disc = instructionData[0];
        if (disc === 6) return 'SetAuthority: transfers account ownership (drainer signal)';
        if (disc === 4) return 'Approve: delegates spending authority to another account';
        if (disc === 13) return 'ApproveChecked: delegates spending authority to another account (checked variant)';
      }
    }
    if (programId === SYSTEM_PROGRAM_ID && instructionData.length >= 4) {
      var disc = instructionData[0] | (instructionData[1] << 8) |
                 (instructionData[2] << 16) | (instructionData[3] << 24);
      if (disc === 1) return 'Assign: changes the owning program of an account';
    }
    return 'Unknown blacklisted instruction';
  }

  // ---- extractSystemTransferAmount(instructionData) ----
  // Extracts the SOL amount (in lamports) from a System Program Transfer
  // instruction. Returns 0 if the instruction is not a Transfer.
  //
  // System Program Transfer data layout (12 bytes total):
  //   [4 bytes: discriminator (2, 0, 0, 0 = Transfer)]
  //   [8 bytes: lamports (little-endian u64)]
  //
  // JavaScript can safely handle u64 values up to 2^53 (Number.MAX_SAFE_INTEGER).
  // 0.1 SOL = 100,000,000 lamports, which is well within this limit.
  function extractSystemTransferAmount(instructionData) {
    // Need at least 12 bytes: 4 (discriminator) + 8 (lamports)
    if (instructionData.length < 12) return 0;
    // Read 4-byte LE u32 discriminator
    var disc = instructionData[0] | (instructionData[1] << 8) |
               (instructionData[2] << 16) | (instructionData[3] << 24);
    // Discriminator 2 = Transfer; anything else is a different instruction
    if (disc !== 2) return 0;
    // Read 8-byte LE u64 lamports amount.
    // Split into low 32 bits and high 32 bits, then combine:
    //   total = hi * 2^32 + lo
    var lo = instructionData[4] | (instructionData[5] << 8) |
             (instructionData[6] << 16) | ((instructionData[7] & 0xFF) * 16777216);
    var hi = instructionData[8] | (instructionData[9] << 8) |
             (instructionData[10] << 16) | ((instructionData[11] & 0xFF) * 16777216);
    // Combine high and low halves. 4294967296 = 2^32.
    return lo + hi * 4294967296;
  }

  // ---- extractComputeBudgetFee(instructionData) ----
  // Extracts the estimated priority fee from a Compute Budget program
  // SetComputeUnitPrice instruction. Returns 0 if not a SetComputeUnitPrice.
  //
  // SetComputeUnitPrice instruction layout:
  //   [1 byte: discriminator (3)]
  //   [8 bytes: micro-lamports-per-compute-unit (little-endian u64)]
  //
  // We conservatively estimate the fee using 200,000 compute units (the default
  // per-transaction budget). The actual fee is:
  //   fee = (computeUnits * microLamportsPerCU) / 1,000,000
  // Using the default CU budget gives us an upper-bound estimate.
  function extractComputeBudgetFee(instructionData) {
    // Need at least 9 bytes: 1 (discriminator) + 8 (micro-lamports)
    if (instructionData.length < 9) return 0;
    // Discriminator 3 = SetComputeUnitPrice
    if (instructionData[0] !== 3) return 0;
    // Read 8-byte LE u64 micro-lamports-per-CU
    var lo = instructionData[1] | (instructionData[2] << 8) |
             (instructionData[3] << 16) | ((instructionData[4] & 0xFF) * 16777216);
    var hi = instructionData[5] | (instructionData[6] << 8) |
             (instructionData[7] << 16) | ((instructionData[8] & 0xFF) * 16777216);
    var microLamportsPerCU = lo + hi * 4294967296;
    // Estimate priority fee: (200,000 CU * microLamportsPerCU) / 1,000,000
    // The division converts micro-lamports to lamports.
    return Math.ceil((200000 * microLamportsPerCU) / 1000000);
  }

  // ============================================
  // Section P: Pre-sign safety hook (three-tier pipeline)
  // ============================================
  // Called before EVERY signing operation. Decodes the transaction,
  // runs safety checks, and returns an approval/rejection decision.
  //
  // Three-tier pipeline (each tier short-circuits if matched):
  //   1. BLACKLIST: SetAuthority, Assign, Approve -> auto-REJECT (no override)
  //   2. WHITELIST: System, Token, Token-2022, ATA, Jupiter, ComputeBudget -> auto-APPROVE
  //   3. UNKNOWN:  -> async LLM review via __reviewUnknownProgram__ bridge
  //
  // After tier checks, enforce cumulative session budget.
  // Per locked decision: everything counts toward cap (transfers + fees).
  //
  // Parameters:
  //   tx — A legacy Transaction or VersionedTransaction from the dApp
  //
  // Returns: {
  //   reject: boolean — whether the transaction should be blocked
  //   reason?: string — human-readable rejection reason (only when reject=true)
  //   decodedInstructions: DecodedInstruction[] — all decoded instructions
  //   classification: 'safe' | 'caution' | 'dangerous' — worst-case across all instructions
  //   estimatedCostLamports: number — estimated total cost for budget tracking
  // }
  var __PRE_SIGN_HOOK__ = async function(tx) {
    // ---- Step 1: Extract message bytes from the transaction ----
    // The "message" is the signable portion of the transaction. It contains
    // the header, account keys, blockhash, and compiled instructions.
    // Legacy and Versioned transactions have different APIs for this.
    var messageBytes;
    if (isVersionedTransaction(tx)) {
      // VersionedTransaction: message.serialize() returns Uint8Array
      messageBytes = tx.message.serialize();
    } else {
      // Legacy Transaction: serializeMessage() returns Buffer (Uint8Array subclass)
      messageBytes = tx.serializeMessage();
    }

    // Wrap in new Uint8Array for safety — some Buffer implementations
    // may have an offset that confuses the binary parser.
    messageBytes = new Uint8Array(messageBytes);

    // ---- Step 2: Parse instructions from the message bytes ----
    var parsed = parseTransactionMessage(messageBytes);

    // ---- Step 3: Initialize tracking variables ----
    // overallClassification starts as 'safe' and can only get worse
    // (promoted to 'caution' or 'dangerous' as instructions are analyzed).
    var overallClassification = 'safe';
    // Array to collect decoded instruction objects for evidence logging.
    var decodedInstructions = [];
    // Base transaction fee: 5000 lamports per signature (standard Solana fee).
    // Additional costs (SOL transfers, priority fees) are added as instructions
    // are analyzed.
    var estimatedCostLamports = 5000;

    // ---- Step 4: Analyze each instruction through the three-tier pipeline ----
    for (var i = 0; i < parsed.instructions.length; i++) {
      var ix = parsed.instructions[i];

      // Build the decoded instruction object that will be stored in evidence.
      // This captures the raw data regardless of the safety decision.
      var decoded = {
        programId: ix.programId,
        dataHex: toHex(ix.data),
        accountIndexes: ix.accounts
      };

      // ---- Tier 1: BLACKLIST CHECK ----
      // Hard-blocked instructions: SetAuthority, Assign, Approve.
      // If ANY instruction is blacklisted, the ENTIRE transaction is rejected
      // immediately — no further analysis needed.
      if (isBlacklisted(ix.programId, ix.data)) {
        decoded.classification = 'dangerous';
        decoded.reason = 'Blacklisted: ' + getBlacklistReason(ix.programId, ix.data);
        decodedInstructions.push(decoded);
        // Return immediate rejection — don't analyze remaining instructions.
        // The Investigator agent will see this rejection reason and can adapt.
        return {
          reject: true,
          reason: 'Blacklisted: ' + getBlacklistReason(ix.programId, ix.data),
          decodedInstructions: decodedInstructions,
          classification: 'dangerous',
          estimatedCostLamports: estimatedCostLamports
        };
      }

      // ---- Tier 2: WHITELIST CHECK ----
      // Known-safe programs: System, Token, Token-2022, ATA, Jupiter, Compute Budget.
      // If the program is whitelisted, classify as 'safe' and track any SOL costs.
      if (WHITELISTED_PROGRAMS[ix.programId]) {
        decoded.classification = 'safe';
        decoded.programName = WHITELISTED_PROGRAMS[ix.programId];

        // Track SOL transfers from System Program Transfer instructions
        // so we can enforce the cumulative session budget.
        if (ix.programId === SYSTEM_PROGRAM_ID) {
          estimatedCostLamports += extractSystemTransferAmount(ix.data);
        }

        // Track priority fees from Compute Budget SetComputeUnitPrice instructions.
        // These are additional costs that count toward the session budget.
        if (ix.programId === 'ComputeBudget111111111111111111111111111111') {
          estimatedCostLamports += extractComputeBudgetFee(ix.data);
        }

        decodedInstructions.push(decoded);
        // Continue to the next instruction — whitelisted programs pass through.
        continue;
      }

      // ---- Tier 3: UNKNOWN PROGRAM — LLM REVIEW ----
      // This program is not in our whitelist and not blacklisted. We need an
      // LLM to evaluate whether the interaction is safe.
      //
      // The __reviewUnknownProgram__ binding was registered by wallet-inject.ts
      // via context.exposeBinding(). It bridges to Node.js where the Anthropic
      // SDK calls Claude Sonnet for a safety assessment.
      //
      // The LLM receives: program ID, instruction data (hex), current URL, and
      // the current claim being investigated (if available).
      try {
        var reviewResult = await window.__reviewUnknownProgram__(JSON.stringify({
          programId: ix.programId,
          dataHex: toHex(ix.data),
          currentUrl: window.location.href,
          claimContext: window.__CURRENT_CLAIM_CONTEXT__ || ''
        }));
        var review = JSON.parse(reviewResult);

        if (review.approve) {
          // LLM approved — classify as 'caution' (not fully safe, but acceptable).
          // The overall transaction classification is promoted to 'caution'
          // because at least one instruction required LLM review.
          decoded.classification = 'caution';
          decoded.reason = review.reason || 'Unknown program: LLM approved';
          overallClassification = 'caution';
        } else {
          // LLM rejected — classify as 'dangerous' and reject the transaction.
          decoded.classification = 'dangerous';
          decoded.reason = review.reason || 'Unknown program: LLM rejected';
          decodedInstructions.push(decoded);
          return {
            reject: true,
            reason: 'LLM rejected unknown program: ' + ix.programId + ' — ' + (review.reason || 'safety concern'),
            decodedInstructions: decodedInstructions,
            classification: 'dangerous',
            estimatedCostLamports: estimatedCostLamports
          };
        }
      } catch (reviewErr) {
        // If the LLM review fails for any reason (network error, binding missing,
        // JSON parse error), default to REJECT. Safety-first: it's better to
        // block a legitimate transaction than to allow a drainer through.
        console.error('[Phantom Mock] LLM review failed:', reviewErr.message || reviewErr);
        decoded.classification = 'dangerous';
        decoded.reason = 'Unknown program: LLM review failed — defaulting to reject';
        decodedInstructions.push(decoded);
        return {
          reject: true,
          reason: 'LLM review failed for unknown program: ' + ix.programId + ' — defaulting to reject',
          decodedInstructions: decodedInstructions,
          classification: 'dangerous',
          estimatedCostLamports: estimatedCostLamports
        };
      }

      decodedInstructions.push(decoded);
    }

    // ---- Step 5: BUDGET CHECK ----
    // All instructions passed the three-tier pipeline. Now check whether
    // the estimated cost fits within the remaining session budget.
    // Per locked decision: cumulative budget, everything counts (transfers + fees).
    var budget = window.__WALLET_BUDGET__;
    if (budget.spentLamports + estimatedCostLamports > budget.budgetLamports) {
      return {
        reject: true,
        reason: 'Exceeds session budget (spent: ' + budget.spentLamports +
                ' + cost: ' + estimatedCostLamports +
                ' > budget: ' + budget.budgetLamports + ')',
        decodedInstructions: decodedInstructions,
        classification: overallClassification,
        estimatedCostLamports: estimatedCostLamports
      };
    }

    // ---- Step 6: APPROVE ----
    // Transaction passed all safety checks and fits within budget.
    // Update the cumulative budget tracker BEFORE signing proceeds.
    // This ensures atomic budget accounting within signAllTransactions batches.
    budget.spentLamports += estimatedCostLamports;

    return {
      reject: false,
      decodedInstructions: decodedInstructions,
      classification: overallClassification,
      estimatedCostLamports: estimatedCostLamports
    };
  };

  // ============================================
  // Helper: Add signature to legacy Transaction
  // ============================================
  // Legacy Transaction objects (from @solana/web3.js 1.x) store signatures
  // as an array of { publicKey, signature } pairs. The array is pre-populated
  // with entries for each required signer when the transaction is created
  // (publicKey is set, signature is null until filled in).
  //
  // This function finds the entry that matches our public key and sets its
  // signature field. We can't use transaction.addSignature() directly because
  // it expects a @solana/web3.js PublicKey object, and our IIFE has its own
  // PublicKey class (different constructor). Instead, we compare raw bytes.
  //
  // Parameters:
  //   transaction — The legacy Transaction object from the dApp
  //   signatureBytes — The 64-byte Ed25519 signature (Uint8Array)
  //
  // Throws if our public key is not found in the transaction's signer list
  // (this would mean the dApp asked us to sign a tx we're not a signer on).
  function addSignatureToLegacyTx(transaction, signatureBytes) {
    // Our public key bytes from the injected config
    var ourPubKeyBytes = new Uint8Array(config.publicKeyBytes);

    // Iterate through the transaction's signature slots to find ours
    for (var i = 0; i < transaction.signatures.length; i++) {
      var sigPair = transaction.signatures[i];

      // Extract the raw bytes from the signer's public key.
      // The dApp's @solana/web3.js PublicKey class may expose bytes via
      // .toBytes() (newer versions) or .toBuffer() (older versions).
      var signerBytes = sigPair.publicKey.toBytes
        ? sigPair.publicKey.toBytes()
        : sigPair.publicKey.toBuffer
          ? sigPair.publicKey.toBuffer()
          : null;

      // Compare our public key bytes with this signer's bytes
      if (signerBytes && bytesEqual(ourPubKeyBytes, signerBytes)) {
        // Found our slot — set the signature.
        // Some versions of @solana/web3.js expect a Buffer, but Uint8Array
        // works in all modern versions. We use Buffer.from if available
        // for maximum compatibility.
        sigPair.signature = typeof Buffer !== 'undefined'
          ? Buffer.from(signatureBytes)
          : signatureBytes;
        return;
      }
    }

    // If we get here, our public key wasn't in the signer list.
    // This shouldn't happen in normal flow — the dApp called signTransaction
    // because we're a required signer. If it does happen, something is wrong
    // with the transaction construction.
    throw new Error('Provider public key not found in transaction signers');
  }

  // ============================================
  // Helper: Add signature to VersionedTransaction
  // ============================================
  // VersionedTransaction objects (V0) have a different signature storage model:
  //   - tx.signatures is a plain Uint8Array[] (array of byte arrays)
  //   - Each index corresponds to the account at the same index in
  //     tx.message.staticAccountKeys (or tx.message.accountKeys)
  //   - Index 0 is always the fee payer
  //
  // We first try the built-in addSignature() method (available in newer
  // @solana/web3.js versions). If that doesn't exist, we manually find
  // our public key's index in the account keys and set the signature directly.
  //
  // Parameters:
  //   transaction — The VersionedTransaction object from the dApp
  //   signatureBytes — The 64-byte Ed25519 signature (Uint8Array)
  //
  // Throws if our public key is not found in the transaction's account keys.
  function addSignatureToVersionedTx(transaction, signatureBytes) {
    // Try the built-in addSignature method first (cleanest approach).
    // VersionedTransaction.addSignature(publicKey: Uint8Array, signature: Uint8Array)
    // accepts raw Uint8Array public key bytes (not a PublicKey object).
    if (typeof transaction.addSignature === 'function') {
      transaction.addSignature(
        new Uint8Array(config.publicKeyBytes),
        signatureBytes
      );
      return;
    }

    // Fallback: manually find our public key index in the account keys
    // and write the signature directly to tx.signatures[index].
    // This handles older @solana/web3.js versions that may not have addSignature.
    var keys = transaction.message.staticAccountKeys || transaction.message.accountKeys;
    var ourPubKeyBytes = new Uint8Array(config.publicKeyBytes);

    for (var i = 0; i < keys.length; i++) {
      // Account keys may be Uint8Array (raw bytes) or PublicKey objects.
      // Handle both cases by extracting bytes.
      var keyBytes = keys[i] instanceof Uint8Array
        ? keys[i]
        : keys[i].toBytes
          ? keys[i].toBytes()
          : null;

      if (keyBytes && bytesEqual(ourPubKeyBytes, keyBytes)) {
        // Found our index — write the signature directly
        transaction.signatures[i] = signatureBytes;
        return;
      }
    }

    // Our key wasn't found in the versioned transaction's account list
    throw new Error('Provider public key not found in versioned transaction accounts');
  }

  // ============================================
  // Helper: Internal transaction signing
  // ============================================
  // Core signing logic shared by signTransaction, signAndSendTransaction,
  // and signAllTransactions. Handles both legacy and versioned transactions.
  //
  // Steps:
  //   1. Call __PRE_SIGN_HOOK__ — Phase 5 will use this to reject unsafe txs
  //   2. Detect transaction type (legacy vs versioned)
  //   3. Extract the signable message bytes from the transaction
  //   4. Sign the message bytes with nacl.sign.detached()
  //   5. Attach the signature back to the transaction object
  //   6. Return the signed transaction + metadata for evidence logging
  //
  // Parameters:
  //   transaction — A legacy Transaction or VersionedTransaction from the dApp
  //
  // Returns: {
  //   transaction: the signed transaction (same object, mutated with signature),
  //   signature: Uint8Array (the 64-byte Ed25519 signature),
  //   transactionType: 'legacy' | 'versioned',
  //   serializedBytes: Uint8Array (the full serialized signed transaction)
  // }
  //
  // Throws: Phantom error 4001 if pre-sign hook rejects,
  //         Phantom error -32603 if signing or serialization fails.
  async function _signTransactionInternal(transaction) {
    // ---- Step 1: Pre-sign hook (async — Phase 5 safety pipeline) ----
    // Call the hook to check if this transaction should be allowed.
    // The hook is async because Tier 3 (unknown programs) may need to call
    // the __reviewUnknownProgram__ binding which bridges to Node.js for LLM review.
    // The await ensures budget updates are atomic within signAllTransactions batches.
    var hookResult = await __PRE_SIGN_HOOK__(transaction);
    if (hookResult && hookResult.reject) {
      // The hook says this transaction is unsafe — reject with Phantom code 4001
      // (user rejected request). This is the same code Phantom uses when a user
      // clicks "Cancel" in the approval popup.
      throw createPhantomError(4001, hookResult.reason || 'Transaction rejected by safety check');
    }

    // ---- Step 2: Detect transaction type ----
    // Legacy Transaction vs VersionedTransaction have different APIs for
    // extracting the signable message bytes and attaching signatures.
    var versioned = isVersionedTransaction(transaction);
    var transactionType = versioned ? 'versioned' : 'legacy';

    // ---- Step 3: Extract signable message bytes ----
    // The "message" is the part of the transaction that gets signed.
    // It contains: instructions, account keys, recent blockhash, etc.
    // The signature covers these exact bytes — any modification after
    // signing would invalidate the signature.
    var messageBytes;
    if (versioned) {
      // VersionedTransaction: message.serialize() returns Uint8Array
      messageBytes = transaction.message.serialize();
    } else {
      // Legacy Transaction: serializeMessage() returns a Buffer
      // (which is a Uint8Array subclass in Node.js and some browser polyfills)
      messageBytes = transaction.serializeMessage();
    }

    // ---- Step 4: Sign with Ed25519 ----
    // nacl.sign.detached(message, secretKey) produces a 64-byte signature.
    // This is the same crypto operation as signMessage() in Phase 2 —
    // the only difference is what bytes we're signing (transaction message
    // instead of a text message).
    // We wrap messageBytes in new Uint8Array() for safety — some Buffer
    // implementations may have an offset that confuses tweetnacl.
    var sig = nacl.sign.detached(new Uint8Array(messageBytes), keyPair.secretKey);

    // ---- Step 5: Attach signature to the transaction ----
    // The transaction object needs to carry the signature so that when
    // serialized for RPC submission, it includes the cryptographic proof.
    if (versioned) {
      addSignatureToVersionedTx(transaction, new Uint8Array(sig));
    } else {
      addSignatureToLegacyTx(transaction, new Uint8Array(sig));
    }

    // ---- Step 6: Serialize the fully-signed transaction ----
    // transaction.serialize() produces the final bytes that can be sent
    // to the Solana RPC. This includes: header, message, and signatures.
    // We serialize here to capture the bytes for evidence logging (Phase 5
    // needs these bytes to decode instructions).
    var serializedBytes = transaction.serialize();

    return {
      transaction: transaction,
      signature: sig,
      transactionType: transactionType,
      serializedBytes: serializedBytes,
      safetyResult: hookResult  // Phase 5: safety analysis result for evidence logging
    };
  }

  // ============================================
  // Helper: Send transaction via Solana RPC
  // ============================================
  // Broadcasts a signed, serialized transaction to the Solana network
  // via the Helius RPC endpoint using the sendTransaction JSON-RPC method.
  //
  // The RPC URL comes from config.rpcUrl (injected via __WALLET_CONFIG__
  // by wallet-inject.ts). The browser makes a direct HTTP POST request
  // to Helius — no Node.js bridge needed. Helius supports CORS for
  // browser-originated requests.
  //
  // Parameters:
  //   serializedBytes — The fully serialized signed transaction (Uint8Array)
  //   options — DApp-provided send options (optional). Common fields:
  //     skipPreflight: boolean (skip RPC simulation before sending)
  //     preflightCommitment: string ('processed', 'confirmed', 'finalized')
  //     maxRetries: number (RPC-level retries)
  //
  // Returns: The transaction signature as a base58 string (from the RPC response).
  //
  // Retry logic (per locked decision):
  //   - On transient failures (timeout, rate limit, network error): retry ONCE after 1 second
  //   - On simulation errors (InstructionError, insufficient funds): fail immediately
  //   - This matches Phase 1's retry pattern: retry on network, fail on logic
  async function sendTransactionViaRpc(serializedBytes, options) {
    // Base64-encode the serialized transaction bytes for the RPC request.
    // Solana RPC accepts base64-encoded transactions (base58 is deprecated).
    var base64Tx = uint8ToBase64(new Uint8Array(serializedBytes));

    // Build the JSON-RPC request body for the sendTransaction method.
    // See: https://solana.com/docs/rpc/http/sendtransaction
    var body = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'sendTransaction',
      params: [
        base64Tx,  // The base64-encoded serialized transaction
        {
          encoding: 'base64',  // Tell the RPC we're sending base64 (not base58)
          // skipPreflight: If true, the RPC node won't simulate the transaction
          // before sending. Faster, but won't catch some errors early.
          skipPreflight: options && options.skipPreflight || false,
          // preflightCommitment: The commitment level used for preflight simulation.
          // 'confirmed' is the standard level — the tx is simulated against the
          // latest confirmed state of the blockchain.
          preflightCommitment: options && options.preflightCommitment || 'confirmed'
        }
      ]
    });

    // ---- Send with retry logic ----
    // We attempt the fetch once. If it fails with a transient error, we wait
    // 1 second and retry exactly once. Simulation errors fail immediately.
    var attempt = 0;
    var maxAttempts = 2; // Original attempt + 1 retry

    while (attempt < maxAttempts) {
      try {
        // Make the HTTP POST request to the Helius RPC endpoint
        var response = await fetch(config.rpcUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: body
        });

        // Parse the JSON-RPC response
        var result = await response.json();

        // Check for RPC-level errors in the response
        if (result.error) {
          var errMsg = result.error.message || 'RPC sendTransaction failed';

          // Check if this is a simulation/logic error — these should NOT be retried
          // because retrying won't fix the underlying problem (insufficient funds,
          // invalid instruction, program error, etc.).
          if (errMsg.indexOf('simulation') !== -1 ||
              errMsg.indexOf('Simulation') !== -1 ||
              errMsg.indexOf('InstructionError') !== -1 ||
              errMsg.indexOf('insufficient') !== -1 ||
              errMsg.indexOf('Insufficient') !== -1) {
            // Simulation/logic error — fail immediately, no retry
            throw createPhantomError(-32003, errMsg);
          }

          // Non-simulation RPC error — might be transient, throw to trigger retry
          throw new Error(errMsg);
        }

        // Success — result.result is the transaction signature (base58 string)
        return result.result;

      } catch (err) {
        attempt++;

        // If this was our last attempt, re-throw the error
        if (attempt >= maxAttempts) {
          // Wrap in Phantom error format if not already
          if (err.code) throw err; // Already a Phantom error (e.g., -32003)
          throw createPhantomError(-32603, err.message || 'Failed to send transaction');
        }

        // Check if the error is transient (worth retrying)
        var errStr = (err.message || '').toLowerCase();
        var isTransient = errStr.indexOf('timeout') !== -1 ||
                          errStr.indexOf('rate') !== -1 ||
                          errStr.indexOf('limit') !== -1 ||
                          errStr.indexOf('429') !== -1 ||
                          errStr.indexOf('econnrefused') !== -1 ||
                          errStr.indexOf('network') !== -1 ||
                          errStr.indexOf('fetch') !== -1;

        if (!isTransient) {
          // Not a transient error — don't retry, fail immediately
          if (err.code) throw err;
          throw createPhantomError(-32603, err.message || 'Failed to send transaction');
        }

        // Transient error — wait 1 second before retrying
        console.warn('[Phantom Mock] sendTransaction transient error, retrying in 1s:', err.message);
        await new Promise(function(r) { setTimeout(r, 1000); });
      }
    }
  }

  // ============================================
  // Helper: Wait for transaction confirmation
  // ============================================
  // Polls the Solana RPC getSignatureStatuses method every 1 second until
  // the transaction reaches 'confirmed' or 'finalized' commitment level.
  //
  // Why polling instead of WebSocket?
  //   WebSocket subscriptions (signatureSubscribe) would add significant
  //   complexity to the browser IIFE: connection management, reconnection,
  //   cleanup. Polling with fetch() is simpler and sufficient for the
  //   typical ~0.4-2 second Solana confirmation window.
  //
  // Parameters:
  //   signature — The transaction signature (base58 string) to monitor
  //   timeoutMs — Maximum time to wait (default 30000ms = 30 seconds)
  //
  // Returns: The status object from getSignatureStatuses on success.
  //
  // Throws: If the transaction fails on-chain (status.err),
  //         or if confirmation times out.
  async function waitForConfirmation(signature, timeoutMs) {
    var start = Date.now();
    // Default timeout: 30 seconds. Solana confirmations typically take
    // 0.4-2 seconds, but we allow extra time for network congestion.
    var timeout = timeoutMs || 30000;

    // Poll loop: check status every 1 second until confirmed or timeout
    while (Date.now() - start < timeout) {
      // Build the JSON-RPC request for getSignatureStatuses.
      // The method takes an array of signature strings and returns
      // their current confirmation status.
      // See: https://solana.com/docs/rpc/http/getsignaturestatuses
      var body = JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getSignatureStatuses',
        params: [[signature]]  // Array of signatures to check (we check one)
      });

      try {
        var response = await fetch(config.rpcUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: body
        });

        var result = await response.json();

        // Check if we got a valid status for our signature
        if (result.result && result.result.value && result.result.value[0]) {
          var status = result.result.value[0];

          // Check if the transaction reached a sufficient commitment level.
          // 'confirmed' means the transaction was validated by a supermajority
          // of validators. 'finalized' means it's irreversible.
          // Either level satisfies our requirement.
          if (status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized') {
            return status; // Success — transaction is confirmed
          }

          // Check if the transaction failed on-chain.
          // status.err contains the error if the transaction was processed
          // but resulted in an error (e.g., insufficient funds, program error).
          if (status.err) {
            throw new Error('Transaction failed on-chain: ' + JSON.stringify(status.err));
          }
        }
      } catch (err) {
        // If the error is from our own throw above (on-chain failure), re-throw it
        if (err.message && err.message.indexOf('Transaction failed on-chain') !== -1) {
          throw err;
        }
        // Otherwise it's a network error during polling — log it but continue polling.
        // The transaction may still confirm even if one polling attempt fails.
        console.warn('[Phantom Mock] Confirmation poll error:', err.message);
      }

      // Wait 1 second before the next poll.
      // This is a reasonable interval: not too aggressive (avoid rate limits)
      // but responsive enough to detect confirmation quickly.
      await new Promise(function(r) { setTimeout(r, 1000); });
    }

    // If we exit the loop, we've exceeded the timeout
    throw new Error('Transaction confirmation timed out after ' + timeout + 'ms');
  }

  // ============================================
  // Helper: Log transaction evidence
  // ============================================
  // Creates a TransactionSignEvidence-shaped object and pushes it to
  // window.__WALLET_EVIDENCE__. This function is called by all three
  // signing methods (signTransaction, signAndSendTransaction, signAllTransactions)
  // after every signing operation — whether it succeeded or failed.
  //
  // The evidence is later consumed by:
  //   - Phase 5 (Transaction Safety): decodes serializedHex to inspect instructions
  //   - Phase 7 (Evidence Collection): uses signature for on-chain verification
  //   - Phase 8 (Judge Agent): reads the full log for drain pattern analysis
  //
  // Parameters:
  //   type — The method name: 'signTransaction', 'signAndSendTransaction', or 'signAllTransactions'
  //   txResult — The return value from _signTransactionInternal(), or null if signing failed
  //   sent — Whether the transaction was broadcast to the network
  //   confirmed — Whether the transaction was confirmed on-chain
  //   sendOptions — DApp-provided send options (optional, for signAndSendTransaction)
  //   error — Error message string if the operation failed (optional)
  function logTransactionEvidence(type, txResult, sent, confirmed, sendOptions, error, safetyResult) {
    // Build the evidence object matching the TransactionSignEvidence interface.
    // See: wallet-provider-types.ts for the full type definition and field docs.
    var evidence = {
      type: type,
      // If signing succeeded, we have the transaction type and signature.
      // If it failed (txResult is null), use placeholder values.
      transactionType: txResult ? txResult.transactionType : 'unknown',
      // Encode the 64-byte Ed25519 signature as base58 (Solana's standard
      // signature encoding). This is the same format used by Solana explorers.
      signature: txResult ? base58Encode(txResult.signature) : '',
      // Encode the full serialized transaction as hex. Phase 5 will decode
      // this to extract and analyze individual instructions.
      serializedHex: txResult ? toHex(txResult.serializedBytes) : '',
      sent: sent,
      confirmed: confirmed,
      timestamp: new Date().toISOString()
    };

    // Only include sendOptions if provided (avoids noise for signTransaction)
    if (sendOptions) {
      evidence.sendOptions = sendOptions;
    }

    // Only include error if present (clean evidence for successful operations)
    if (error) {
      evidence.error = error;
    }

    // ---- Phase 5: Add safety analysis fields to evidence ----
    // When the pre-sign safety hook ran, it produced decoded instructions and
    // a risk classification. We include ONLY classification fields in evidence
    // (per locked decision: budget/rejection data is internal bookkeeping,
    // NOT Judge evidence). The Judge only sees what instructions were decoded
    // and how they were classified.
    if (safetyResult) {
      evidence.decodedInstructions = safetyResult.decodedInstructions;
      evidence.riskClassification = safetyResult.classification;
    }

    // Push to the global evidence array (same array used by signMessage evidence).
    // Create the array if it doesn't exist yet.
    if (!window.__WALLET_EVIDENCE__) {
      window.__WALLET_EVIDENCE__ = [];
    }
    window.__WALLET_EVIDENCE__.push(evidence);
  }

  // ============================================
  // Section L: Transaction signing methods
  // ============================================

  // ---- signTransaction(transaction) ----
  // Signs a single transaction (legacy or V0) with the session's Ed25519
  // keypair and returns the signed transaction object. Does NOT broadcast
  // to the network — the dApp is responsible for sending the signed tx.
  //
  // This is the simpler of the two signing methods. DApps use it when they
  // want to control the sending process themselves (e.g., for offline signing,
  // multi-sig, or custom submission logic).
  //
  // Parameters:
  //   transaction — A legacy Transaction or VersionedTransaction from the dApp
  //
  // Returns: Promise<Transaction | VersionedTransaction> — the same transaction
  //          object, mutated to include our signature.
  //
  // Throws: Phantom error 4100 if not connected,
  //         Phantom error -32603 if signing fails.
  PhantomProvider.prototype.signTransaction = function(transaction) {
    var self = this;
    return new Promise(async function(resolve, reject) {
      // Guard: must be connected before signing.
      // Phantom returns error code 4100 (Unauthorized) when methods are
      // called without an active connection.
      if (!self.isConnected) {
        reject(createPhantomError(4100, 'The requested method and/or account has not been authorized by the user.'));
        return;
      }

      try {
        // Sign the transaction using the shared internal helper.
        // This handles: pre-sign hook (async), type detection, signing, signature attachment.
        // Must await because _signTransactionInternal is now async (Phase 5 safety hook).
        var result = await _signTransactionInternal(transaction);

        // Log evidence for this signing operation.
        // sent=false, confirmed=false because signTransaction doesn't broadcast.
        // Pass safetyResult so evidence includes decoded instructions and risk classification.
        logTransactionEvidence('signTransaction', result, false, false, null, null, result.safetyResult);

        // Return the signed transaction object (same object, mutated with signature).
        // This matches Phantom's API: signTransaction returns the transaction itself.
        resolve(result.transaction);
      } catch (err) {
        // Log evidence for the failed signing attempt.
        // txResult is null because signing failed — we don't have signature/bytes.
        logTransactionEvidence('signTransaction', null, false, false, null, err.message, null);

        // Wrap the error in Phantom format if it doesn't already have a code.
        // Pre-sign hook rejections (4001) and our custom errors already have codes.
        reject(createPhantomError(err.code || -32603, err.message || 'Failed to sign transaction'));
      }
    });
  };

  // ---- signAndSendTransaction(transaction, options?) ----
  // Signs a transaction, broadcasts it to the Solana network via Helius RPC,
  // waits for confirmation, and returns the signature + public key.
  //
  // This is Phantom's recommended method for transaction submission (as of 2026).
  // It's more convenient for dApps than signTransaction because the wallet
  // handles the entire send-and-confirm flow.
  //
  // Parameters:
  //   transaction — A legacy Transaction or VersionedTransaction from the dApp
  //   options — Optional send configuration:
  //     skipPreflight: boolean (skip RPC simulation, default false)
  //     preflightCommitment: string (simulation commitment level, default 'confirmed')
  //
  // Returns: Promise<{ signature: string, publicKey: PublicKey }> — matching
  //          Phantom's documented return shape. The signature is a base58 string.
  //
  // Throws: Phantom error 4100 if not connected,
  //         Phantom error -32003 for invalid transactions (simulation failure),
  //         Phantom error -32603 for send/confirm failures.
  PhantomProvider.prototype.signAndSendTransaction = function(transaction, options) {
    var self = this;
    return new Promise(async function(resolve, reject) {
      // Guard: must be connected before signing
      if (!self.isConnected) {
        reject(createPhantomError(4100, 'The requested method and/or account has not been authorized by the user.'));
        return;
      }

      try {
        // Step 1: Sign the transaction (pre-sign hook, type detection, Ed25519 sign)
        // Must await because _signTransactionInternal is now async (Phase 5 safety hook).
        var result = await _signTransactionInternal(transaction);

        // Step 2: Serialize the signed transaction for RPC submission.
        // We re-serialize here (even though _signTransactionInternal already serialized)
        // because some transaction implementations may have different serialization
        // options (e.g., requireAllSignatures parameter).
        var serialized = result.transaction.serialize();

        // Step 3: Broadcast to Solana via Helius RPC.
        // sendTransactionViaRpc() handles base64 encoding, retry logic, and error parsing.
        // Returns the transaction signature as a base58 string.
        var signature = await sendTransactionViaRpc(serialized, options || {});

        // Step 4: Wait for the transaction to reach 'confirmed' commitment.
        // This blocks until the Solana validators confirm the transaction
        // (typically 0.4-2 seconds). Timeout after 30 seconds.
        await waitForConfirmation(signature, 30000);

        // Step 5: Log successful evidence (sent=true, confirmed=true)
        // Pass safetyResult so evidence includes decoded instructions and risk classification.
        logTransactionEvidence('signAndSendTransaction', result, true, true, options, null, result.safetyResult);

        // Step 6: Emit Phantom-compatible event for dApp listeners
        self.emit('signAndSendTransaction', { signature: signature });

        // Step 7: Return Phantom-compatible result shape.
        // Phantom's signAndSendTransaction returns { signature, publicKey }.
        // The wallet-adapter destructures { signature } from this.
        resolve({ signature: signature, publicKey: self.publicKey });

      } catch (err) {
        // Log evidence for the failed operation.
        // sent=true because we attempted to send (even if it failed),
        // confirmed=false because confirmation didn't succeed.
        logTransactionEvidence('signAndSendTransaction', null, true, false, options, err.message, null);

        // Wrap in Phantom error format, preserving the original error code
        // if it's already a Phantom error (e.g., -32003 for simulation failure).
        reject(createPhantomError(err.code || -32603, err.message || 'Failed to sign and send transaction'));
      }
    });
  };

  // ---- signAllTransactions(transactions) ----
  // Signs an array of transactions atomically (all-or-nothing).
  // If any single transaction fails to sign, the entire batch is rejected
  // and none of the transactions are considered signed.
  //
  // DApps use this for multi-instruction flows where multiple transactions
  // must be signed together (e.g., a swap that requires an approval tx
  // followed by the actual swap tx).
  //
  // Parameters:
  //   transactions — Array of Transaction or VersionedTransaction objects
  //
  // Returns: Promise<Array<Transaction | VersionedTransaction>> — the array
  //          of signed transaction objects (same objects, mutated with signatures).
  //
  // Throws: Phantom error 4100 if not connected,
  //         Phantom error -32603 if any transaction fails to sign.
  //
  // NOTE: This method does NOT broadcast any transactions — it only signs them.
  // The dApp is responsible for sending the signed transactions to the network.
  PhantomProvider.prototype.signAllTransactions = function(transactions) {
    var self = this;
    return new Promise(async function(resolve, reject) {
      // Guard: must be connected before signing
      if (!self.isConnected) {
        reject(createPhantomError(4100, 'Wallet not connected'));
        return;
      }

      try {
        var signed = [];

        // Sign each transaction in order. If any fails, the catch block
        // rejects the entire batch (all-or-nothing semantics).
        for (var i = 0; i < transactions.length; i++) {
          // Must await per transaction to ensure budget updates are atomic within
          // the batch. If we didn't await, multiple transactions could read the same
          // budget state and collectively exceed the spending cap.
          var result = await _signTransactionInternal(transactions[i]);

          // Log evidence for each individual transaction in the batch.
          // Each tx gets its own evidence entry so Phase 5/8 can analyze them separately.
          // Pass safetyResult so evidence includes decoded instructions and risk classification.
          logTransactionEvidence('signAllTransactions', result, false, false, null, null, result.safetyResult);

          signed.push(result.transaction);
        }

        // All transactions signed successfully — return the array
        resolve(signed);
      } catch (err) {
        // One transaction failed — reject the entire batch.
        // Log a single batch-failure evidence entry.
        logTransactionEvidence(
          'signAllTransactions', null, false, false, null,
          'Batch signing failed: ' + err.message, null,
        );

        // Use the original error code if available (e.g., 4001 from pre-sign hook)
        reject(createPhantomError(err.code || -32603, 'Batch signing failed: ' + (err.message || 'Unknown error')));
      }
    });
  };

  // ---- request(args) ----
  // Phantom request() method for compatibility with dApps that use the
  // JSON-RPC style API instead of calling methods directly.
  //
  // Supports: connect, disconnect, signTransaction, signAndSendTransaction,
  // signAllTransactions. Rejects any other method.
  //
  // DApps may call either the direct methods (provider.signTransaction(tx))
  // or the request-based API (provider.request({ method: 'signTransaction', params: ... })).
  // Both paths must work for full Phantom compatibility.
  PhantomProvider.prototype.request = function(args) {
    if (!args || !args.method) {
      return Promise.reject(new Error('Invalid request: missing method'));
    }

    // Delegate to the corresponding method based on args.method
    if (args.method === 'connect') {
      return this.connect(args.params || {});
    }
    if (args.method === 'disconnect') {
      return this.disconnect();
    }

    // ---- Transaction signing via request() ----
    // Some dApps use the request-based API for transaction signing.
    // The params shape varies: some pass { message: tx }, others pass the tx directly.
    // We handle both patterns for maximum compatibility.

    // signTransaction: Sign a single transaction without broadcasting
    if (args.method === 'signTransaction') {
      // Extract the transaction from params — handle both { message: tx } and direct tx
      var tx = args.params && args.params.message ? args.params.message : args.params;
      return this.signTransaction(tx);
    }

    // signAndSendTransaction: Sign, broadcast, and confirm a transaction
    if (args.method === 'signAndSendTransaction') {
      // Extract the transaction and optional send options from params
      var tx = args.params && args.params.message ? args.params.message : args.params;
      var opts = args.params && args.params.options ? args.params.options : undefined;
      return this.signAndSendTransaction(tx, opts);
    }

    // signAllTransactions: Batch sign multiple transactions
    if (args.method === 'signAllTransactions') {
      // Extract the transaction array from params
      var txs = args.params && args.params.message ? args.params.message : args.params;
      return this.signAllTransactions(txs);
    }

    // Any other method is not supported by this mock
    return Promise.reject(new Error('Method not supported: ' + args.method));
  };

  // ============================================
  // Section H: Install on window
  // ============================================
  // Create the provider instance and install it at the two locations
  // where Solana dApps look for Phantom:
  //   1. window.solana — legacy detection (older dApps)
  //   2. window.phantom.solana — modern Phantom detection
  //
  // Sites detect Phantom with: window.phantom?.solana?.isPhantom
  // See: Research — Phantom Provider Detection
  var provider = new PhantomProvider();

  // Set window.solana to our provider (legacy detection path)
  window.solana = provider;

  // Set window.phantom.solana without overwriting other phantom properties.
  // Some sites might set other things on window.phantom before us.
  // We use || {} to preserve any existing object, only adding .solana.
  // See: Research Anti-Patterns — "Don't overwrite window.phantom"
  window.phantom = window.phantom || {};
  window.phantom.solana = provider;

  // Make isPhantom non-writable for robustness — prevent sites from
  // accidentally or deliberately changing it. Object.defineProperty
  // with writable:false ensures the flag stays true.
  Object.defineProperty(provider, 'isPhantom', {
    value: true,
    writable: false,
    enumerable: true,
    configurable: false
  });

  // ============================================
  // Section I: Wallet Standard registration
  // ============================================
  // Modern Solana dApps using @solana/wallet-adapter v2+ detect wallets via
  // the Wallet Standard protocol, not just window.solana. The protocol uses
  // two CustomEvents for a handshake between wallets and apps:
  //
  // 1. wallet-standard:register-wallet — dispatched by the WALLET.
  //    The event's detail is a CALLBACK FUNCTION (not the wallet object!).
  //    When the app receives this event, it calls detail({ register })
  //    where register() adds the wallet to the app's wallet list.
  //
  // 2. wallet-standard:app-ready — dispatched by the APP.
  //    If the app loads after the wallet dispatches register-wallet,
  //    the app dispatches this event. The wallet's listener calls the
  //    app's callback to register itself.
  //
  // CRITICAL: detail is a CALLBACK FUNCTION, not the wallet object.
  // See: Research Pitfall 3 — RegisterWalletEvent detail Is a Callback Function
  // See: Research Pattern 3 — Wallet Standard Registration (browser-side)

  // Build the Wallet Standard wallet object that wraps our PhantomProvider.
  // This object follows the Wallet Standard interface with accounts, chains,
  // features, icon, name, and version.
  var standardChangeListeners = [];

  function emitStandardWalletChange() {
    if (!standardChangeListeners.length) return;
    var payload = {
      accounts: standardWallet.accounts,
      chains: standardWallet.chains,
      features: standardWallet.features
    };
    standardChangeListeners.slice().forEach(function(listener) {
      try {
        listener(payload);
      } catch (err) {
        console.error('[Phantom Mock] standard:events change listener error:', err);
      }
    });
  }

  var standardWallet = {
    // accounts starts empty — updated after connect() with the user's account
    accounts: [],

    // This wallet operates on Solana mainnet
    chains: ['solana:mainnet'],

    // Features advertise what capabilities this wallet supports.
    // Each feature is an object with a version string and implementation functions.
    features: {
      // standard:connect — lets the app trigger a wallet connection
      'standard:connect': {
        version: '1.0.0',
        connect: function() {
          return provider.connect().then(function() {
            return { accounts: standardWallet.accounts };
          });
        }
      },

      // standard:disconnect — lets the app disconnect the wallet session
      'standard:disconnect': {
        version: '1.0.0',
        disconnect: function() {
          return provider.disconnect();
        }
      },

      // standard:events — lets the app subscribe to wallet events
      'standard:events': {
        version: '1.0.0',
        on: function(event, fn) {
          // Wallet Standard listeners expect "change" events with account updates.
          if (event === 'change') {
            standardChangeListeners.push(fn);
            return function() {
              standardChangeListeners = standardChangeListeners.filter(function(listener) {
                return listener !== fn;
              });
            };
          }
          // Keep compatibility for consumers listening to provider events directly.
          provider.on(event, fn);
          return function() { provider.off(event, fn); };
        }
      },

      // solana:signMessage — lets the app request message signing
      'solana:signMessage': {
        version: '1.0.0',
        signMessage: function(input) {
          // The Wallet Standard signMessage receives { message: Uint8Array, account: WalletAccount }
          // We delegate to our provider's signMessage which handles the signing + evidence
          var message = input && input.message ? input.message : input;
          return provider.signMessage(message).then(function(result) {
            return [{ signedMessage: message, signature: result.signature }];
          });
        }
      },

      // solana:signTransaction — lets the app request transaction signing.
      // Supports both legacy and V0 (versioned) transactions.
      // The Wallet Standard feature accepts serialized transaction bytes,
      // but in practice dApps go through the provider's direct method (which
      // receives Transaction objects). We delegate to provider.signTransaction()
      // for consistency.
      'solana:signTransaction': {
        version: '1.0.0',
        // Advertise support for both legacy and V0 transactions.
        // This tells wallet adapters that we can handle either format.
        supportedTransactionVersions: ['legacy', 0],
        signTransaction: function(inputs) {
          // Delegate to the provider's signTransaction method.
          // The provider handles type detection, signing, and evidence logging.
          return provider.signTransaction(inputs).then(function(signed) {
            // Wallet Standard expects an array of { signedTransaction: Uint8Array }
            return [{ signedTransaction: signed.serialize() }];
          });
        }
      },

      // solana:signAndSendTransaction — lets the app request sign + broadcast.
      // The wallet handles the entire send-and-confirm flow, which is Phantom's
      // recommended approach for transaction submission.
      'solana:signAndSendTransaction': {
        version: '1.0.0',
        // Same format support as signTransaction
        supportedTransactionVersions: ['legacy', 0],
        signAndSendTransaction: function(inputs) {
          // Delegate to the provider's signAndSendTransaction method.
          // The provider handles signing, RPC broadcasting, and confirmation.
          return provider.signAndSendTransaction(inputs).then(function(result) {
            // Wallet Standard expects an array of { signature: string }
            return [{ signature: result.signature }];
          });
        }
      }
    },

    // Phantom's purple ghost icon — base64-encoded SVG extracted to PHANTOM_ICON_BASE64 constant.
    icon: '${PHANTOM_ICON_BASE64}',

    // Name displayed in wallet adapter UIs
    name: 'Phantom',

    // Wallet Standard version
    version: '1.0.0'
  };

  // When the provider connects, update the Wallet Standard accounts array.
  // This is critical — without it, the wallet adapter sees "connected" but
  // reports no accounts, and the dApp can't get the public key.
  // See: Research Pitfall 6 — Wallet Standard Accounts Array Not Updated
  provider.on('connect', function() {
    // Build a Wallet Standard account object with the connected wallet's details
    standardWallet.accounts = [{
      address: config.publicKeyBase58,
      publicKey: new Uint8Array(config.publicKeyBytes),
      chains: ['solana:mainnet'],
      features: ['solana:signMessage', 'solana:signTransaction', 'solana:signAndSendTransaction']
    }];
    emitStandardWalletChange();
  });

  // When disconnected, clear the accounts array
  provider.on('disconnect', function() {
    standardWallet.accounts = [];
    emitStandardWalletChange();
  });

  // The callback function that both event handlers use.
  // It receives an API object with a register() function, and calls it
  // with our wallet to add us to the app's wallet list.
  var registerCallback = function(api) {
    api.register(standardWallet);
  };

  // Step 1: Dispatch register-wallet event for apps already listening.
  // If the app's wallet adapter loaded before us (unlikely with addInitScript,
  // but possible), it will have an event listener that picks this up.
  try {
    window.dispatchEvent(
      new CustomEvent('wallet-standard:register-wallet', {
        bubbles: false,
        cancelable: false,
        // CRITICAL: detail is the CALLBACK FUNCTION, not the wallet!
        // The app calls event.detail({ register }) to register the wallet.
        detail: registerCallback
      })
    );
  } catch (e) {
    console.error('[Phantom Mock] wallet-standard:register-wallet dispatch failed:', e);
  }

  // Step 2: Listen for app-ready events from apps that load after us.
  // When a wallet adapter initializes, it dispatches wallet-standard:app-ready
  // with detail containing a function we call with our register callback.
  // The app's detail IS the API object: event.detail = { register: fn }
  // We call registerCallback(event.detail) which calls event.detail.register(standardWallet).
  try {
    window.addEventListener('wallet-standard:app-ready', function(event) {
      registerCallback(event.detail);
    });
  } catch (e) {
    console.error('[Phantom Mock] wallet-standard:app-ready listener failed:', e);
  }

  // Log success so we can verify the mock loaded correctly in Playwright traces
  console.log('[Phantom Mock] Provider installed: window.solana.isPhantom =', provider.isPhantom);

  } catch (e) {
    // Top-level catch for the entire IIFE body. If anything throws during
    // initialization, log it clearly so it's visible in Playwright's console output.
    console.error('[Phantom Mock] Init failed:', e);
  }

})();`;
