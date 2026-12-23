import { QueryClient, QueryCache, MutationCache } from '@tanstack/react-query';
import { createLogger } from '@taurent/shared/utils/logger';
import { reportProtectedFailure, reportProtectedSuccess } from '../sync/protectedRequestHealth';

const logger = createLogger({ component: 'QueryClient' });

/**
 * Create optimized QueryClient configuration
 */
export function createQueryClient() {
  return new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        // Log resource and scope only: key details can hold server paths
        logger.error(`${query.queryKey.slice(0, 3).join('/')}:`, error);
        // Report protected query failures for connected-server outage detection
        reportProtectedFailure(query.queryKey, error);
      },
      onSuccess: (_data, query) => {
        // Report protected query success to clear outage state
        reportProtectedSuccess(query.queryKey);
      },
    }),
    mutationCache: new MutationCache({
      onError: (error) => {
        // Log mutation errors
        logger.error('Mutation error:', error);
      },
    }),
    defaultOptions: {
      queries: {
        // Stale time - data is considered fresh for 30 seconds
        staleTime: 1000 * 30,

        // Garbage collection time - unused data is cached for 5 minutes
        gcTime: 1000 * 60 * 5,

        // Retry failed queries 3 times
        retry: 3,
        retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 30000),

        // Don't refetch on window focus (mobile apps don't need this)
        refetchOnWindowFocus: false,

        // Refetch on reconnect
        refetchOnReconnect: true,

        // Error handling
        throwOnError: false,

        // Network mode
        networkMode: 'online',
      },
      mutations: {
        // IPC writes may already have succeeded. Never retry or queue them for reconnect.
        retry: false,
        networkMode: 'always',
      },
    },
  });
}
