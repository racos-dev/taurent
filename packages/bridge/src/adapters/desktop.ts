// Desktop bridge adapter
import { createTauriTransport } from '../transport/tauriTransport';
import type { Transport } from '../transport/transport';
import type {
  AppUpdateInfo,
  AppUpdateProgress,
  DesktopBridge,
  NativeMenuState,
  NativeUiLabels,
  NativeUiAction,
  ResolveResult,
} from '../contracts/interfaces';
export type {
  AppUpdateInfo,
  AppUpdateProgress,
  NativeMenuState,
  NativeUiLabels,
  NativeUiAction,
  ResolveResult,
} from '../contracts/interfaces';
import type {
  OperationResponse,
  TorrentFilesResponse,
  TorrentFilesEnvelope,
  AddTorrentOptions,
  DownloadLimitResponse,
  UploadLimitResponse,
  PathMapping,
} from '../types';
import { DESKTOP_CAPABILITIES } from '../contracts/capabilities';
import {
  createCommonCommandHelpers,
  createSessionHelpers,
  createServerHelpers,
  createQbClientHelpers,
  createSyncHelpers,
  createWorkspaceViewHelpers,
  toNativeAddTorrentOptions,
} from '../sharedBridge';

/**
 * Creates a desktop bridge adapter with an optional injected transport.
 * If no transport is provided, uses the default Tauri transport.
 *
 * Injection lets tests pass a mock transport.
 */
export function createDesktopBridge(transport?: Transport): DesktopBridge {
  const t = transport ?? createTauriTransport();

  // Shared helpers
  const common = createCommonCommandHelpers(t);
  const session = createSessionHelpers(t);
  const servers = createServerHelpers(t);
  const qb = createQbClientHelpers(t);
  const sync = createSyncHelpers(t);
  const workspaceView = createWorkspaceViewHelpers(t);

  async function cmdSetTorrentCategory(hashes: string[], category: string): Promise<OperationResponse> {
    return t.invoke<OperationResponse>('set_torrent_category', { hashes, category });
  }

  async function cmdAddTorrentTags(hashes: string[], tags: string[]): Promise<OperationResponse> {
    return t.invoke<OperationResponse>('add_torrent_tags', { hashes, tags });
  }

  async function cmdRemoveTorrentTags(hashes: string[], tags: string[]): Promise<OperationResponse> {
    return t.invoke<OperationResponse>('remove_torrent_tags', { hashes, tags });
  }

  async function cmdGetTorrentFiles(hash: string): Promise<TorrentFilesEnvelope> {
    return t.invoke<TorrentFilesEnvelope>('get_torrent_files', { hash });
  }

  async function cmdAddTorrent(options: AddTorrentOptions): Promise<OperationResponse> {
    return t.invoke<OperationResponse>('add_torrent_options', {
      options: toNativeAddTorrentOptions(options),
    });
  }

  async function cmdAddPeers(hashes: string[], peers: string[]): Promise<OperationResponse> {
    return t.invoke<OperationResponse>('add_peers', { hashes, peers });
  }

  async function cmdGetDownloadLimit(): Promise<DownloadLimitResponse> {
    return t.invoke('get_download_limit');
  }

  async function cmdSetDownloadLimit(limit: number): Promise<OperationResponse> {
    return t.invoke<OperationResponse>('set_download_limit', { limit });
  }

  async function cmdGetUploadLimit(): Promise<UploadLimitResponse> {
    return t.invoke('get_upload_limit');
  }

  async function cmdSetUploadLimit(limit: number): Promise<OperationResponse> {
    return t.invoke<OperationResponse>('set_upload_limit', { limit });
  }

  async function cmdCreateCategory(category: string, savePath: string): Promise<OperationResponse> {
    return t.invoke<OperationResponse>('create_category', { category, savePath });
  }

  async function getPathMappings(serverId: string): Promise<PathMapping[]> {
    return t.invoke<PathMapping[]>('get_path_mappings', { serverId });
  }

  async function setPathMappings(serverId: string, mappings: PathMapping[]): Promise<void> {
    return t.invoke<void>('set_path_mappings', { serverId, mappings });
  }

  // Return the adapter object
  return {
    capabilities: DESKTOP_CAPABILITIES,

    ...session,

    async checkForUpdate(): Promise<AppUpdateInfo | null> {
      const updater = await import('../desktop/updater');
      return updater.checkForUpdate();
    },

    async downloadAndInstallUpdate(onProgress?: (event: AppUpdateProgress) => void): Promise<void> {
      const updater = await import('../desktop/updater');
      return updater.downloadAndInstallUpdate(onProgress);
    },

    async relaunchApp(): Promise<void> {
      const updater = await import('../desktop/updater');
      return updater.relaunchApp();
    },

    torrents: {
      ...common.torrents,
      saveFile: (download) => t.invoke<boolean>('save_torrent_file', { download }),
      setCategory: cmdSetTorrentCategory,
      addTags: cmdAddTorrentTags,
      removeTags: cmdRemoveTorrentTags,
      async getFiles(hash: string): Promise<TorrentFilesResponse> {
        try {
          const response = await cmdGetTorrentFiles(hash);
          const files = response.files;
          console.info(
            `[bridge] getFiles hash=${hash.slice(0, 8)}… file_count=${files.length}`,
          );
          if (files.length === 0) {
            console.warn(
              `[bridge] getFiles hash=${hash.slice(0, 8)}… returned EMPTY file list`,
            );
          }
          return files;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.error(
            `[bridge] getFiles hash=${hash.slice(0, 8)}… FAILED: ${msg}`,
            err,
          );
          throw err;
        }
      },
      addTorrent: cmdAddTorrent,
      addPeers: cmdAddPeers,
    },

    transfer: {
      ...common.transfer,
      getDownloadLimit: cmdGetDownloadLimit,
      setDownloadLimit: cmdSetDownloadLimit,
      getUploadLimit: cmdGetUploadLimit,
      setUploadLimit: cmdSetUploadLimit,
    },

    categories: {
      ...common.categories,
      createCategory: cmdCreateCategory,
    },

    tags: {
      ...common.tags,
      addTorrentTags: cmdAddTorrentTags,
      removeTorrentTags: cmdRemoveTorrentTags,
    },

    application: common.application,

    qBClient: {
      ...qb,
      ...sync,
      ...workspaceView,
      transferRssRules: (action, serverId, sessionGeneration) =>
        t.invoke<OperationResponse | null>('transfer_rss_rules', { action, serverId, sessionGeneration }),
    },

    async exitApp(): Promise<void> {
      return t.invoke('exit_app');
    },

    async getPathMappings(serverId: string): Promise<PathMapping[]> {
      return getPathMappings(serverId);
    },

    async setPathMappings(serverId: string, mappings: PathMapping[]): Promise<void> {
      return setPathMappings(serverId, mappings);
    },

    async syncMenuState(state: NativeMenuState): Promise<void> {
      return t.invoke('sync_menu_state', { state });
    },

    async syncNativeUiLabels(labels: NativeUiLabels): Promise<void> {
      return t.invoke('sync_native_ui_labels', { labels });
    },

    async getPendingNativeUiActions(): Promise<NativeUiAction[]> {
      return t.invoke('get_pending_native_ui_actions');
    },

    async getPendingViewActions(): Promise<string[]> {
      return t.invoke('get_pending_view_actions');
    },

    async setViewListenersReady(): Promise<void> {
      return t.invoke('set_view_listeners_ready');
    },

    async resetViewListenersReady(): Promise<void> {
      return t.invoke('reset_view_listeners_ready');
    },

    async getDownloadCompletionNotificationsEnabled(): Promise<boolean> {
      return t.invoke<boolean>('get_download_completion_notifications_enabled');
    },

    async setDownloadCompletionNotificationsEnabled(enabled: boolean): Promise<void> {
      return t.invoke<void>('set_download_completion_notifications_enabled', { enabled });
    },

    async resolveLocalPath(serverId: string, serverPath: string): Promise<ResolveResult> {
      return t.invoke<ResolveResult>('resolve_local_path', { serverId, serverPath });
    },

    async openLocalPath(path: string): Promise<void> {
      return t.invoke<void>('open_local_path', { path });
    },

    async revealLocalItem(path: string): Promise<void> {
      return t.invoke<void>('reveal_local_item', { path });
    },

    servers: {
      ...servers,
      sessionSwitchServerById: session.sessionSwitchServerById,
    },
  };
}

/**
 * Desktop bridge adapter - uses default Tauri transport.
 * Use createDesktopBridge(transport?) for custom transport injection.
 */
export const BridgeAdapter = createDesktopBridge();
