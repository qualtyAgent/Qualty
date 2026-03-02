/**
 * prom-client Registry singleton.
 *
 * Creates a custom Registry and starts default Node.js process metric
 * collection (heap, CPU, GC, event loop lag). Domain-specific metrics
 * (verification runs, claims, LLM calls) are defined in `metrics.ts`
 * and registered against the `registry` exported here.
 */

import { collectDefaultMetrics, Registry } from 'prom-client';

/**
 * Custom prom-client registry — avoids polluting the global default registry.
 *
 * Exported so `MetricsRecorder` (in `metrics.ts`) can register domain-specific
 * counters, histograms, and gauges against it. The `MetricsController` also
 * imports this directly to serialize the exposition text and read the content type.
 */
export const registry = new Registry();

// Collect Node.js process metrics automatically (heap, CPU, event loop lag,
// GC, etc.). The `backend_` prefix is prepended to all default metric names,
// e.g. `backend_nodejs_heap_size_used_bytes`.
collectDefaultMetrics({ register: registry, prefix: 'backend_' });
