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
  const { data } = useQuery({
    queryKey: freeSpaceKey(scope, path),
    // Advisory only. The native side logs the failure; resolving keeps the path
    // out of the query-error log and never affects adding the torrent.
    queryFn: () => bridge.getFreeSpaceAtPath(path as string).then((r) => r.free_space, () => null),
    enabled,
    staleTime: 0,
    gcTime: 0,
  });
  return enabled ? data : undefined;
}
