import { QueryClient, QueryKey } from '@tanstack/react-query';

/**
 * Create optimistic update handlers for useMutation
 */
export function createOptimisticMutation<TData, TVariables>(
  queryClient: QueryClient,
  queryKey: QueryKey,
  updateFn: (oldData: TData, variables: TVariables) => TData
) {
  return {
    onMutate: async (variables: TVariables) => {
      // Cancel outgoing refetches
      await queryClient.cancelQueries({ queryKey });

      // Snapshot previous value
      const previousData = queryClient.getQueryData<TData>(queryKey);

      // Optimistically update
      if (previousData) {
        queryClient.setQueryData<TData>(queryKey, (old) => {
          if (!old) {return old;}
          return updateFn(old, variables);
        });
      }

      return { previousData };
    },

    onError: (_err: Error, _variables: TVariables, context: { previousData: TData | undefined } | undefined) => {
      // Rollback on error
      if (context?.previousData) {
        queryClient.setQueryData(queryKey, context.previousData);
      }
    },

    onSettled: () => {
      // Always refetch after error or success
      queryClient.invalidateQueries({ queryKey });
    },
  };
}

/**
 * Optimistic update for preferences
 */
export function createPreferencesOptimisticUpdate(
  queryClient: QueryClient,
  queryKey: QueryKey = ['preferences']
) {
  return {
    updatePreference: <K extends string>(key: K, value: unknown) => {
      return createOptimisticMutation(
        queryClient,
        queryKey,
        (oldData: Record<string, unknown>) => {
          return { ...oldData, [key]: value };
        }
      );
    },

    updatePreferences: (prefs: Record<string, unknown>) => {
      return createOptimisticMutation(
        queryClient,
        queryKey,
        (oldData: Record<string, unknown>) => {
          return { ...oldData, ...prefs };
        }
      );
    },
  };
}
