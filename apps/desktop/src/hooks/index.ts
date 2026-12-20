// Hooks barrel — single source of truth for desktop app hooks.
// Platform-specific wiring for web-core factories lives here.

import { BridgeAdapter } from '@taurent/bridge/adapters/desktop'
import { useQBClient } from '../connection/QBClientProvider';
import { createAddTorrentHook } from '@taurent/web-core/torrents';
import {
  createTorrentWorkspaceViewProvider,
} from '@taurent/web-core/screens';
import { useLiveTorrentList } from './torrents/useLiveTorrentList';

// ─── Workspace provider ───────────────────────────────────────────────────────

export const TorrentWorkspaceViewProvider = createTorrentWorkspaceViewProvider(
  BridgeAdapter,
  useLiveTorrentList,
);

// ─── Rest of hooks (unchanged) ───────────────────────────────────────────────

export const useAddTorrent = createAddTorrentHook({
  bridge: BridgeAdapter,
  scopeProvider: useQBClient,
});

export {
  useCategories,
  useCreateCategory,
  useRemoveCategories,
  useSetTorrentCategory,
} from './platform/useCategories';
export {
  useTags,
  useCreateTags,
  useDeleteTags,
  useAddTorrentTags,
  useRemoveTorrentTags,
} from './platform/useTags';
export {
  usePreferences,
  useToggleSpeedLimitsMode,
} from './settings/useSettings';
export { useFiltersFormState } from '@taurent/web-core/hooks';
