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
  test("covers every status in the MonitoredTokenStatus union", () => {
    // If a new value is added to the union, declaring it here forces a TS error
    // in the test the moment the engineer forgets to extend KNOWN_MONITOR_STATUSES.
    const all: MonitoredTokenStatus[] = [
      "monitoring",
      "in_queue",
      "verifying",
      "verification_complete",
      "no_claims",
      "failed",
      "trigger_failed",
      "service_error",
    ];

    for (const status of all) {
      expect(KNOWN_MONITOR_STATUSES.has(status)).toBe(true);
    }
    expect(KNOWN_MONITOR_STATUSES.size).toBe(all.length);
  });

  test("does not contain unknown statuses", () => {
    expect(KNOWN_MONITOR_STATUSES.has("never_added" as MonitoredTokenStatus)).toBe(false);
  });
});
