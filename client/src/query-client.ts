// Standalone replacement for the SDK's shared `spaceQueryClient`.
//
// The Hatch runtime supplied a pre-tuned TanStack QueryClient (conservative
// retries so a struggling backend is not hammered). Outside Muse there is
// no host to tune it, so we construct the equivalent locally: bounded
// retries with backoff for queries, no retry on permanent action errors
// (4xx), and no refetch-on-window-focus storms.

import { QueryClient } from "@tanstack/react-query";
import { ActionError } from "./action-client";

const PERMANENT_STATUSES = new Set([400, 401, 403, 404, 409, 413, 415, 422]);

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => {
        if (error instanceof ActionError && PERMANENT_STATUSES.has(error.status)) return false;
        return failureCount < 3;
      },
      retryDelay: (attempt) => Math.min(30_000, 1_000 * 2 ** attempt),
      refetchOnWindowFocus: false,
      staleTime: 0,
    },
    mutations: {
      retry: false,
    },
  },
});
