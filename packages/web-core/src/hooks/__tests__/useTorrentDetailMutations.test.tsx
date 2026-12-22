import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createDefaultInvalidator } from '../../session/resourceInvalidation';
import { torrentTrackersKey, torrentWebseedsKey } from '../../query/keys';
import { useTorrentDetailMutations } from '../useTorrentMutations';

it('invalidates only the submitted tracker query after switching torrents and sessions', async () => {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const scope = { serverId: 'one', sessionGeneration: 1, isConnected: true };
  const ok = { server_id: 'one', session_generation: 1, success: true };
  let finish!: (value: typeof ok) => void;
  const pending = new Promise<typeof ok>((resolve) => { finish = resolve; });
  const torrents = {
    addTrackers: vi.fn().mockReturnValueOnce(pending).mockRejectedValueOnce(new Error('failed')),
    addWebSeeds: vi.fn().mockResolvedValue(ok),
    editWebSeed: vi.fn().mockResolvedValue(ok),
    removeWebSeeds: vi.fn().mockResolvedValue(ok),
  };
  const bridge = { torrents, transfer: { banPeers: vi.fn() } };
  const onError = vi.fn();
  const { result, rerender } = renderHook(
    ({ scope, hash }) => useTorrentDetailMutations(scope, hash, bridge, onError),
    {
      initialProps: { scope, hash: 'a' },
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    },
  );

  const request = result.current.addTrackerMutation.mutateAsync({ hash: 'a', urls: 'tracker' });
  await waitFor(() => expect(torrents.addTrackers).toHaveBeenCalledWith('a', 'tracker'));
  rerender({ scope: { ...scope, serverId: 'two', sessionGeneration: 2 }, hash: 'b' });
  finish(ok);
  await request;
  expect(invalidate).toHaveBeenCalledWith({ queryKey: torrentTrackersKey(scope, 'a') });

  await expect(result.current.addTrackerMutation.mutateAsync({ hash: 'b', urls: 'tracker' })).rejects.toThrow('failed');
  expect(onError).toHaveBeenCalledOnce();
  await result.current.addHttpSourcesMutation.mutateAsync({ hash: 'b', urls: ' one , , two\r\n\n three, ' });
  await result.current.editHttpSourceMutation.mutateAsync({ hash: 'b', origUrl: 'one', newUrl: 'three' });
  await result.current.removeHttpSourceMutation.mutateAsync({ hash: 'b', urls: 'two' });
  expect(torrents.addWebSeeds).toHaveBeenCalledWith('b', 'one|two|three');
  expect(torrents.editWebSeed).toHaveBeenCalledWith('b', 'one', 'three');
  expect(torrents.removeWebSeeds).toHaveBeenCalledWith('b', 'two');
  expect(invalidate).toHaveBeenCalledTimes(1);

  createDefaultInvalidator(client).handleResourceInvalidated({
    server_id: 'one', session_generation: 1, resource: 'torrent-webseeds:a',
  });
  expect(invalidate).toHaveBeenLastCalledWith({ queryKey: torrentWebseedsKey(scope, 'a') });
});
