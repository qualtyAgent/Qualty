// Manual mock for the `langfuse` npm package.
// The real package uses dynamic import() in langfuse-core, which crashes
// Jest's VM on Node.js 24 (ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG).
// Since tests never actually send traces, this stub is sufficient.

export class Langfuse {
  trace() {
    return { id: 'mock-trace' };
  }
  shutdownAsync() {
    return Promise.resolve();
  }
}
