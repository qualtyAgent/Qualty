/** Filter chip statuses displayed in the toolbar. `no_claims` is a sub-toggle under Complete. */
export type FilterChipStatus = "monitoring" | "in_queue" | "verifying" | "verification_complete" | "failed";

/** Filter state for the monitor toolbar. */
export interface MonitorFilterState {
  /** Active status filters — empty means show all. */
  active: Set<FilterChipStatus>;
  /** When `verification_complete` is active, also include `no_claims` tokens. */
  includeNoClaims: boolean;
}

export const EMPTY_FILTER: MonitorFilterState = { active: new Set(), includeNoClaims: false };
