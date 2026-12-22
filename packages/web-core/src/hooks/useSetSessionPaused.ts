import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query';
import type { QueryScope } from '../query/scope';

/**
 * Pause or resume the whole session. No optimistic update: the state shown comes
 * from live sync. At most one request per session is in flight.
 */
export function useSetSessionPaused(
  bridge: { setSessionPaused(paused: boolean): Promise<unknown> },
  { serverId, sessionGeneration }: QueryScope,
) {
  const queryClient = useQueryClient();
  const mutationKey = ['session-paused', serverId, sessionGeneration];
  const { mutateAsync } = useMutation({
    mutationKey,
    mutationFn: (paused: boolean) => bridge.setSessionPaused(paused),
    // Send once, now or never: no retry and no replay after coming back online.
    retry: false,
    networkMode: 'always',
  });
  const isPending = useIsMutating({ mutationKey }) > 0;

  const setSessionPaused = async (paused: boolean) => {
    if (queryClient.isMutating({ mutationKey }) > 0) return;
    await mutateAsync(paused);
  };

  return { setSessionPaused, isPending };
}
