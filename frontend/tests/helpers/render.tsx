/**
 * Shared test helpers for React hook and component tests.
 *
 * Provides a fresh QueryClient wrapper (prevents cache leaking between tests)
 * and a Zustand store reset helper.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { useVerificationStore } from "@/features/verification/store";

/** Creates a fresh QueryClient + wrapper for renderHook / render tests. */
export const createQueryWrapper = (): {
  Wrapper: React.FC<{ children: React.ReactNode }>;
  queryClient: QueryClient;
} => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

  const Wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  return { Wrapper, queryClient };
};

/** Resets the Zustand verification store — call in `beforeEach` to prevent state leaking. */
export const resetVerificationStore = (): void => useVerificationStore.getState().reset();
