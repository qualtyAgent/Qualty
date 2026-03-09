// ============================================
// sharedDiscovery.ts — Cross-claim discovery bus
// ============================================
// Lightweight in-memory channel for sharing discoveries between parallel claims.
// Created once per verifyClaims() run, passed to all claim pipelines.
//
// Current use: budget blocks. When claim C1 discovers that an action costs more
// SOL than the wallet has, sibling claims C2/C3 can read that discovery and
// immediately declare budget-limited if the same action is a prerequisite for
// their own feature — saving steps and cost.
//
// Design principles:
//   - Publish-subscribe with no acknowledgment (fire-and-forget)
//   - Thread-safe by nature (single JS event loop — no mutex needed)
//   - Zero overhead when empty (most runs have no budget blocks)
//   - Extensible to other discovery types later (just add to the union)

/** A budget block discovery — a sibling claim couldn't afford an on-chain action. */
export interface BudgetBlockEvent {
  type: 'budget_blocked';
  /** The on-chain action that was too expensive (e.g., "mint .molt domain"). */
  action: string;
  /** Why the action couldn't be completed (e.g., "requires 0.4 SOL but wallet has 0.1 SOL"). */
  reason: string;
  /** Which claim published this discovery (e.g., "Claim 1: Mint .molt domain"). */
  fromClaim: string;
  /** ISO timestamp of when the discovery was published. */
  publishedAt: string;
}

/** Union of all discovery event types. Add new types here as the bus expands. */
export type DiscoveryEvent = BudgetBlockEvent;

/**
 * SharedDiscovery — cross-claim discovery bus for a single verification run.
 *
 * One instance is created per verifyClaims() call and shared across all
 * parallel claim pipelines. Claims publish discoveries when they hit
 * actionable blockers, and sibling claims read them at each investigator step.
 *
 * The bus is append-only — discoveries are never removed during a run.
 */
export class SharedDiscovery {
  /** All discoveries published during this run, in chronological order. */
  private readonly events: DiscoveryEvent[] = [];

  /**
   * Publish a discovery to the bus. Sibling claims will see it on their next step.
   * @param event — the discovery event to publish
   */
  publish(event: DiscoveryEvent): void {
    this.events.push(event);
  }

  /**
   * Get all discoveries published so far, optionally excluding a specific claim.
   *
   * @param excludeClaim — claim label to exclude (prevents a claim from seeing its own
   *   discoveries). Pass the same string used in `fromClaim` when publishing.
   * @returns Array of discovery events from sibling claims (empty if no discoveries).
   */
  getForSibling(excludeClaim: string): DiscoveryEvent[] {
    return this.events.filter((e) => e.fromClaim !== excludeClaim);
  }

  /** Total number of discoveries on the bus (for logging). */
  get size(): number {
    return this.events.length;
  }
}

/**
 * Formats sibling discoveries into a text block for injection into the
 * investigator's LLM prompt. Returns an empty string when there are no
 * relevant sibling discoveries — zero cost when the bus is empty.
 *
 * @param discoveries — sibling discovery events (already filtered by excludeClaim)
 * @returns Formatted text block to append to the user message, or empty string
 */
export function formatSiblingDiscoveries(discoveries: DiscoveryEvent[]): string {
  if (discoveries.length === 0) return '';

  const lines = discoveries.map((d) => {
    if (d.type === 'budget_blocked') {
      return `- ${d.fromClaim} could not complete "${d.action}": ${d.reason}`;
    }
    // Future discovery types would have their own formatting here
    return `- ${d.fromClaim}: ${(d as BudgetBlockEvent).action}`;
  });

  return (
    `\n[SIBLING DISCOVERY]\n` +
    `Another claim in this scan hit a budget limitation:\n` +
    `${lines.join('\n')}\n` +
    `If YOUR claim requires the same action as a prerequisite (e.g., you need to mint a domain ` +
    `to access a dashboard, but minting was too expensive), call declare_budget_limited immediately ` +
    `instead of wasting steps trying. If this discovery is NOT relevant to your claim, ignore it.`
  );
}
