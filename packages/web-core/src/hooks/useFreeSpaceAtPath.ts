import { useQuery } from '@tanstack/react-query';
import type { FreeSpaceResponse } from '@taurent/bridge';
import type { AppCapabilities } from '../capabilities';
import { freeSpaceKey } from '../query/keys';
import type { QueryScope } from '../query/scope';

/**
 * Free bytes at `path` on the server. `null` means unavailable; `undefined`
 * means there is nothing to show (no destination, older server, still loading).
 */
export function useFreeSpaceAtPath(
  bridge: { getFreeSpaceAtPath(path: string): Promise<FreeSpaceResponse> },
  scope: QueryScope & { capabilities: AppCapabilities },
  path: string | null,
): number | null | undefined {
  const enabled = scope.isConnected && scope.capabilities.supportsFreeSpaceAtPath && path !== null;
  const { data, isError } = useQuery({
    queryKey: freeSpaceKey(scope, path),
    // Advisory only, so no retries. A failure must still reject: a resolved query
    // tells the outage tracker that the server answered.
    queryFn: () => bridge.getFreeSpaceAtPath(path as string).then((r) => r.free_space),
    retry: false,
    enabled,
    staleTime: 0,
    gcTime: 0,
  });
  return enabled ? (isError ? null : data) : undefined;
}
