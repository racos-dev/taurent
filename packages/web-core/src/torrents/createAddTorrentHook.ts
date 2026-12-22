// Add torrent hook factory — creates a platform-specific useAddTorrent hook
// from a bridge adapter.
//
// Previously lived in apps/mobile/src/hooks/useAddTorrent.ts. Moved to web-core
// so both platforms can share the same wiring.

import type { AddTorrentOptions } from '@taurent/bridge';
import {
  useAddTorrent as useAddTorrentCore,
  type UseAddTorrentResult,
} from './useAddTorrent';

export interface AddTorrentBridge {
  torrents: {
    addTorrent: (options: AddTorrentOptions) => Promise<unknown>;
  };
}

export function createAddTorrentHook({ bridge }: { bridge: AddTorrentBridge }) {
  return function useAddTorrent(): UseAddTorrentResult {
    return useAddTorrentCore({
      addTorrentFn: (torrentOptions: AddTorrentOptions) =>
        bridge.torrents.addTorrent(torrentOptions) as Promise<unknown>,
    });
  };
}
