// Manual mock for the `langfuse` npm package.
// The real package uses dynamic import() in langfuse-core, which crashes
// Jest's VM on Node.js 24 (ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG).
// Since tests never actually send traces, this stub is sufficient.

export class Langfuse {
  /** Stores the options passed to the constructor for test assertions. */
  _options: Record<string, unknown>;

  constructor(options: Record<string, unknown> = {}) {
    this._options = options;
  }

  trace() {
    return { id: 'mock-trace' };
  }

  flushAsync() {
    return Promise.resolve();
  }

  shutdownAsync() {
    return Promise.resolve();
  }
}
