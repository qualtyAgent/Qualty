import { queryKeys } from "@/api/queryKeys";

describe("queryKeys", () => {
  test("verificationStatus includes address", () => {
    expect(queryKeys.verificationStatus("abc")).toEqual(["verification-status", "abc"]);
  });

  test("jobStatus includes jobId", () => {
    expect(queryKeys.jobStatus("job-1")).toEqual(["job-status", "job-1"]);
  });

  test("queueStatus returns static key", () => {
    expect(queryKeys.queueStatus()).toEqual(["queue-status"]);
  });

  test("sprintResult includes address", () => {
    expect(queryKeys.sprintResult("xyz")).toEqual(["sprint-result", "xyz"]);
  });
});
