import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { SyncTorrentPeers } from '@taurent/shared/types/qbittorrent';
import type { QBClientContextValue } from '../../session';
import { createTorrentDetailHooks, type TorrentDetailBridge } from '../createTorrentDetailHooks';

function renderPeers() {
  const client = new QueryClient();
  const scope = { serverId: 'one', sessionGeneration: 1, isConnected: true, isHydrated: true };
  const sync = vi.fn<TorrentDetailBridge['torrents']['syncTorrentPeers']>();
  const { useTorrentPeers } = createTorrentDetailHooks({
    bridge: {
      torrents: {
        syncTorrentPeers: sync,
        getProperties: vi.fn(),
        getTrackers: vi.fn(),
        getFiles: vi.fn(),
        getWebSeeds: vi.fn(),
      },
    },
    scopeProvider: () => scope as QBClientContextValue,
  });
  const { result, rerender } = renderHook(
    (hash) => useTorrentPeers(hash, { enabled: false }),
    {
      initialProps: 'a',
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    },
  );
  return { scope, sync, rerender, poll: async () => (await result.current.refetch()).data };
}

it('preserves partial peer fields, applies zero contribution and removes departed peers', async () => {
  const { sync, poll } = renderPeers();
  sync.mockResolvedValueOnce({ rid: 1, full_update: true, peers: { p: { contribution: 1.25, client: 'test' } } })
    .mockResolvedValueOnce({ rid: 2, full_update: false, peers: { p: { dl_speed: 10 } } })
    .mockResolvedValueOnce({ rid: 3, full_update: false, peers: { p: { contribution: 0 } } })
    .mockResolvedValueOnce({ rid: 4, full_update: false, peers_removed: ['p'] })
    .mockResolvedValueOnce({ rid: 5, full_update: false, peers: { p: { port: 80 } } });

  await poll();
  expect(await poll()).toMatchObject([{ client: 'test', contribution: 1.25, dl_speed: 10 }]);
  expect(await poll()).toMatchObject([{ contribution: 0, dl_speed: 10 }]);
  expect(await poll()).toEqual([]);
  expect(await poll()).toMatchObject([{ port: 80, contribution: undefined }]);
});

it('isolates revisions and rows across late torrent responses, reconnects and server switches', async () => {
  const { scope, sync, rerender, poll } = renderPeers();
  let resolve!: (delta: SyncTorrentPeers) => void;
  sync.mockResolvedValueOnce({ rid: 3, full_update: true, peers: { a: { contribution: 1 } } })
    .mockReturnValueOnce(new Promise((done) => { resolve = done; }))
    .mockResolvedValueOnce({ rid: 7, full_update: true, peers: { b: { contribution: 0 } } })
    .mockResolvedValue({ rid: 8, full_update: false });

  await poll();
  const late = poll();
  rerender('b');
  await poll();
  expect(sync).toHaveBeenLastCalledWith('b', 0);
  resolve({ rid: 42, full_update: false, peers: { a: { contribution: 2 } } });
  await late;
  expect(await poll()).toMatchObject([{ key: 'b', contribution: 0 }]);
  expect(sync).toHaveBeenLastCalledWith('b', 7);

  scope.sessionGeneration++;
  rerender('b');
  expect(await poll()).toEqual([]);
  expect(sync).toHaveBeenLastCalledWith('b', 0);
  scope.serverId = 'two';
  rerender('b');
  await poll();
  expect(sync).toHaveBeenLastCalledWith('b', 0);
});
