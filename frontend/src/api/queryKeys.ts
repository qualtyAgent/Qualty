/**
 * Centralized query key factory for TanStack Query.
 *
 * All query keys are defined here so cache invalidation, prefetching,
 * and refetching always reference the same keys. Prevents typo bugs
 * from hardcoding key strings across hooks.
 *
 * @example
 * ```ts
 * // In a hook:
 * useQuery({ queryKey: queryKeys.verificationStatus(address), ... })
 *
 * // To invalidate from anywhere:
 * queryClient.invalidateQueries({ queryKey: queryKeys.verificationStatus(address) })
 *
 * // To invalidate ALL verification status queries at once:
 * queryClient.invalidateQueries({ queryKey: ["verification-status"] })
 * ```
 */
export const queryKeys = {
  /** Status polling for `/dashboard/:address` page. */
  verificationStatus: (address: string) => ["verification-status", address] as const,

  /** Single job status polling by BullMQ job ID. */
  jobStatus: (jobId: string) => ["job-status", jobId] as const,

  /** Full queue status for the dashboard queue section. */
  queueStatus: () => ["queue-status"] as const,

  /** Cached sprint result for a token address. */
  sprintResult: (address: string) => ["sprint-result", address] as const,
};
