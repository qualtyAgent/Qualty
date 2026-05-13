import { isRetryableStatus, KNOWN_MONITOR_STATUSES, type MonitoredTokenStatus } from "@/features/monitor/types";

describe("isRetryableStatus", () => {
  test("returns true for failed", () => {
    expect(isRetryableStatus("failed")).toBe(true);
  });

  test("returns true for trigger_failed", () => {
    expect(isRetryableStatus("trigger_failed")).toBe(true);
  });

  test("returns true for service_error", () => {
    expect(isRetryableStatus("service_error")).toBe(true);
  });

  test.each(["monitoring", "in_queue", "verifying", "verification_complete", "no_claims"] as const)(
    "returns false for %s",
    (status) => {
      expect(isRetryableStatus(status)).toBe(false);
    },
  );
});

describe("KNOWN_MONITOR_STATUSES", () => {
  // Compile-time exhaustiveness: if a new MonitoredTokenStatus union member
  // is added but missing from `ALL_STATUSES` below, `_Missing` is no longer
  // `never` and the `_exhaustive` assignment fails compilation. The `[T]
  // extends [never]` form (tuple-wrapped) is required because a bare
  // `T extends never ?` conditional distributes over `never` and collapses
  // to `never`, defeating the check.
  const ALL_STATUSES = [
    "monitoring",
    "in_queue",
    "verifying",
    "verification_complete",
    "no_claims",
    "failed",
    "trigger_failed",
    "service_error",
  ] as const satisfies readonly MonitoredTokenStatus[];

  type _Missing = Exclude<MonitoredTokenStatus, (typeof ALL_STATUSES)[number]>;
  const _exhaustive: [_Missing] extends [never] ? "ok" : ["missing", _Missing] = "ok";
  void _exhaustive;

  test("covers every status in the MonitoredTokenStatus union", () => {
    // Runtime safety net: catches the inverse case where KNOWN_MONITOR_STATUSES
    // is missing an entry that the union (and ALL_STATUSES) does include.
    for (const status of ALL_STATUSES) {
      expect(KNOWN_MONITOR_STATUSES.has(status)).toBe(true);
    }
    expect(KNOWN_MONITOR_STATUSES.size).toBe(ALL_STATUSES.length);
  });

  test("does not contain unknown statuses", () => {
    expect(KNOWN_MONITOR_STATUSES.has("never_added" as MonitoredTokenStatus)).toBe(false);
  });
});
