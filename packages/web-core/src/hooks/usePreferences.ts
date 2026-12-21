// Shared preferences query hook — renderer-only, bridge-agnostic.

import { useQuery } from '@tanstack/react-query';
import type { HydratedQueryScope } from '../query/scope';
import { preferencesKey } from '../query/keys';
import { DEFAULT_STALE_TIME } from '../query/scope';

export interface UsePreferencesResult<TPreferences> {
  preferences: TPreferences | undefined;
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  refetch: () => void;
}

export function usePreferencesHydrated<TPreferences>({
  scope,
  queryFn,
  staleTime = DEFAULT_STALE_TIME,
}: {
  scope: HydratedQueryScope;
  queryFn: () => Promise<TPreferences>;
  staleTime?: number;
}): UsePreferencesResult<TPreferences> {
  const { isConnected, isHydrated, serverId } = scope;

  const result = useQuery<TPreferences, Error>({
    queryKey: preferencesKey(scope),
    queryFn,
    enabled: isConnected && isHydrated && serverId !== null,
    staleTime,
  });


  return {
    preferences: result.data,
    isLoading: result.isLoading,
    isError: result.isError,
    error: result.error,
    refetch: result.refetch,
  };
}