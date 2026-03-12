// Tests for the wallet init script IIFE wrapping (wallet-inject.ts).
// Verifies that __WALLET_CONFIG__ and nacl are NOT accessible to page JavaScript
// after the init script runs — only window.solana / window.phantom.solana should
// be set on the global scope.
//
// We can't import injectWalletProvider directly (it depends on Playwright,
// readFileSync, and wallet sessions), so we test the script assembly logic
// by verifying the structure of a simulated fullScript output.

describe('wallet init script isolation', () => {
  // Simulate the same assembly logic used in wallet-inject.ts (Step 5).
  // Uses placeholder values for the parts we don't need to test (nacl source,
  // provider source). The important thing is the IIFE wrapping structure.
  const buildFullScript = (config: string, naclSource: string, providerSource: string): string => {
    return [
      '(() => {',
      `const __WALLET_CONFIG__ = ${config};`,
      naclSource,
      providerSource,
      'delete self.nacl;',
      '})();',
    ].join('\n');
  };

  const mockConfig = JSON.stringify({ seed: [1, 2, 3], publicKeyBase58: 'abc' });
  const mockNacl = 'self.nacl = { sign: {} };';
  const mockProvider = '(function() { window.solana = { isPhantom: true }; })();';

  test('wraps entire script in an IIFE', () => {
    const script = buildFullScript(mockConfig, mockNacl, mockProvider);

    // Starts with IIFE open, ends with IIFE close
    expect(script.startsWith('(() => {')).toBe(true);
    expect(script.trimEnd().endsWith('})();')).toBe(true);
  });

  test('__WALLET_CONFIG__ is declared inside the IIFE (function-scoped)', () => {
    const script = buildFullScript(mockConfig, mockNacl, mockProvider);

    // __WALLET_CONFIG__ should appear AFTER the IIFE opening
    const iifeOpen = script.indexOf('(() => {');
    const configDecl = script.indexOf('const __WALLET_CONFIG__');
    expect(configDecl).toBeGreaterThan(iifeOpen);
  });

  test('nacl global is deleted after provider runs', () => {
    const script = buildFullScript(mockConfig, mockNacl, mockProvider);

    // delete self.nacl should appear AFTER the provider source
    const providerPos = script.indexOf(mockProvider);
    const deletePos = script.indexOf('delete self.nacl');
    expect(deletePos).toBeGreaterThan(providerPos);
  });

  test('__WALLET_CONFIG__ is inaccessible from simulated page JS', () => {
    const script = buildFullScript(mockConfig, mockNacl, mockProvider);

    // Execute the script in an isolated JS context (simulates addInitScript)
    // then check that __WALLET_CONFIG__ is not accessible at the top level.
    // We provide self/window as the browser would, using Function() to create
    // a scope similar to browser eval.
    const testScript = `
      var self = globalThis;
      var window = globalThis;
      ${script}
      try {
        return typeof __WALLET_CONFIG__;
      } catch {
        return 'undefined';
      }
    `;

    // Function() executes in a clean scope — __WALLET_CONFIG__ from the IIFE
    // is function-scoped and should not leak to the outer scope.
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const result = new Function(testScript)();
    expect(result).toBe('undefined');
  });

  test('nacl is inaccessible from simulated page JS', () => {
    const script = buildFullScript(mockConfig, mockNacl, mockProvider);

    // self.nacl is deleted at the end of the IIFE, so it should be undefined
    // after the script runs. We mock self = globalThis for Node.js.
    const testScript = `
      var self = globalThis;
      var window = globalThis;
      ${script}
      return typeof self.nacl;
    `;

    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const result = new Function(testScript)();
    expect(result).toBe('undefined');
  });

  test('window.solana survives the IIFE scope', () => {
    const script = buildFullScript(mockConfig, mockNacl, mockProvider);

    // The provider IIFE sets window.solana explicitly — it should be accessible
    // after the outer IIFE finishes because it's set on the window object.
    const testScript = `
      var self = globalThis;
      var window = globalThis;
      ${script}
      return typeof window.solana;
    `;

    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const result = new Function(testScript)();
    expect(result).toBe('object');
  });
});
