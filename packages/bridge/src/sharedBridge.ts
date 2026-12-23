import type { Preferences } from '@taurent/shared/types/qbittorrent';
import type { SpeedLimits } from '@taurent/shared';
import type { Transport } from './transport';
import type {
  OperationResponse,
  SetShareLimitsInput,
  AddTorrentOptions,
  TorrentListParams,
  TorrentListResponse,
  TorrentPropertiesEnvelope,
  TorrentPropertiesResponse,
  TorrentTrackersEnvelope,
  TorrentTrackersResponse,
  TorrentWebseedsResponse,
  SyncTorrentPeers,
  TransferInfoResponse,
  SpeedLimitsModeResponse,
  SpeedLimitsResponse,
  DownloadLimitResponse,
  UploadLimitResponse,
  CategoriesResponse,
  TagsResponse,
  PreferencesResponse,
  DefaultSavePathResponse,
  FreeSpaceResponse,
  SavedServerSummary,
  AddServerInput,
  UpdateServerInput,
  RSSItemsResponse,
  RSSRulesResponse,
  RssRuleInput,
  MaindataSnapshotResponse,
  MaindataSyncHealth,
  MaindataSyncChangedEvent,
  WorkspaceView,
  WorkspaceViewRequest,
  SearchPlugin,
  SearchResults,
  SearchStatus,
} from './types';

// -----------------------------------------------------------------------------
// Session lifecycle helpers
// These are ~100% identical between desktop and mobile.
// Extract once; both adapters import and call with their transport.
// -----------------------------------------------------------------------------

export interface SessionHelpers {
  getSessionSnapshot: () => Promise<import('./types').SessionSnapshot>;
  sessionConnectById: (serverId: string) => Promise<number>;
  sessionDisconnect: () => Promise<number>;
  sessionReconnect: () => Promise<number>;
  sessionSwitchServerById: (serverId: string) => Promise<number>;
  getSessionGeneration: () => Promise<number>;
  getSessionStatus: () => Promise<import('./types').SessionStatus>;
  sessionHealthCheck: () => Promise<boolean>;
}

export function createSessionHelpers(t: Transport): SessionHelpers {
  return {
    getSessionSnapshot: () => t.invoke<import('./types').SessionSnapshot>('get_session_snapshot'),
    sessionConnectById: (serverId) => t.invoke<number>('session_connect_by_id', { serverId }),
    sessionDisconnect: () => t.invoke<number>('session_disconnect'),
    sessionReconnect: () => t.invoke<number>('session_reconnect'),
    sessionSwitchServerById: (serverId) =>
      t.invoke<number>('session_switch_server_by_id', { serverId }),
    getSessionGeneration: () => t.invoke<number>('get_session_generation'),
    getSessionStatus: () => t.invoke<import('./types').SessionStatus>('get_session_status'),
    sessionHealthCheck: () => t.invoke<boolean>('session_health_check'),
  };
}

export function createCommonCommandHelpers(t: Transport) {
  function addTorrentTags(hashes: string[], tags: string[]) {
    return t.invoke<OperationResponse>('add_torrent_tags', { hashes, tags });
  }

  function removeTorrentTags(hashes: string[], tags: string[]) {
    return t.invoke<OperationResponse>('remove_torrent_tags', { hashes, tags });
  }

  return {
    torrents: {
      addTags: addTorrentTags,
      removeTags: removeTorrentTags,
      async addTorrent(options: AddTorrentOptions): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('add_torrent_options', {
          options: toNativeAddTorrentOptions(options),
        });
      },
      async setCategory(hashes: string[], category: string): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('set_torrent_category', { hashes, category });
      },
      async getList(params?: TorrentListParams): Promise<TorrentListResponse> {
        return t.invoke<TorrentListResponse>('get_torrent_list', {
          query: {
            filter: params?.filter ?? null,
            category: params?.category ?? null,
            tag: params?.tag ?? null,
            sort: params?.sort ?? null,
            reverse: params?.reverse ?? null,
            limit: params?.limit ?? null,
            offset: params?.offset ?? null,
            hashes: params?.hashes ?? null,
          },
        });
      },
      async pause(hashes: string[]): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('pause_torrents', { hashes });
      },
      async resume(hashes: string[]): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('resume_torrents', { hashes });
      },
      async delete(hashes: string[], deleteFiles: boolean, sessionGeneration: number): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('delete_torrents', { hashes, deleteFiles, sessionGeneration });
      },
      async recheck(hashes: string[]): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('recheck_torrents', { hashes });
      },
      async reannounce(hashes: string[]): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('reannounce_torrents', { hashes });
      },
      async setForceStart(hashes: string[], value: boolean): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('set_force_start', { hashes, value });
      },
      async setName(hash: string, name: string): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('set_torrent_name', { hash, name });
      },
      async setComment(hash: string, comment: string, sessionGeneration: number): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('set_torrent_comment', { hash, comment, sessionGeneration });
      },
      async setLocation(hashes: string[], location: string): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('set_torrent_location', { hashes, location });
      },
      async increasePriority(hashes: string[]): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('increase_priority', { hashes });
      },
      async decreasePriority(hashes: string[]): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('decrease_priority', { hashes });
      },
      async topPriority(hashes: string[]): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('top_priority', { hashes });
      },
      async bottomPriority(hashes: string[]): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('bottom_priority', { hashes });
      },
      async setDownloadLimit(hashes: string[], limit: number): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('set_torrent_download_limit', { hashes, limit });
      },
      async setUploadLimit(hashes: string[], limit: number): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('set_torrent_upload_limit', { hashes, limit });
      },
      async setFilePriority(hash: string, ids: number[], priority: number): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('set_file_priority', { hash, ids, priority });
      },
      async addTrackers(hash: string, urls: string): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('add_trackers', { hash, urls });
      },
      async editTracker(hash: string, origUrl: string, newUrl: string): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('edit_tracker', { hash, origUrl, newUrl });
      },
      async removeTrackers(hash: string, urls: string): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('remove_trackers', { hash, urls });
      },
      async getWebSeeds(hash: string): Promise<TorrentWebseedsResponse> {
        return t.invoke<TorrentWebseedsResponse>('get_torrent_webseeds', { hash });
      },
      async addWebSeeds(hash: string, urls: string): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('add_webseeds', { hash, urls });
      },
      async editWebSeed(hash: string, origUrl: string, newUrl: string): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('edit_webseed', { hash, origUrl, newUrl });
      },
      async removeWebSeeds(hash: string, urls: string): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('remove_webseeds', { hash, urls });
      },
      async renameFile(hash: string, oldPath: string, newPath: string): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('rename_file', { hash, oldPath, newPath });
      },
      async renameFolder(hash: string, oldPath: string, newPath: string): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('rename_folder', { hash, oldPath, newPath });
      },
      async getDownloadLimit(hashes: string[]): Promise<DownloadLimitResponse> {
        return t.invoke<DownloadLimitResponse>('get_torrent_download_limit', { hashes });
      },
      async getUploadLimit(hashes: string[]): Promise<UploadLimitResponse> {
        return t.invoke<UploadLimitResponse>('get_torrent_upload_limit', { hashes });
      },
      async syncTorrentPeers(hash: string, rid?: number): Promise<SyncTorrentPeers> {
        return t.invoke<SyncTorrentPeers>('sync_torrent_peers', { hash, rid: rid ?? null });
      },
      async setAutoManagement(hashes: string[], enable: boolean): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('set_auto_management', { hashes, enable });
      },
      async setShareLimits(input: SetShareLimitsInput): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('set_share_limits', input);
      },
      async setSequentialDownload(hashes: string[], value: boolean): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('set_sequential_download', { hashes, value });
      },
      async setFirstLastPiecePriority(hashes: string[], value: boolean): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('set_first_last_piece_priority', { hashes, value });
      },
      async setSuperSeeding(hashes: string[], value: boolean): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('set_super_seeding', { hashes, value });
      },
      async exportTorrent(hash: string, savePath: string): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('export_torrent', { hash, savePath });
      },
      async getProperties(hash: string): Promise<TorrentPropertiesResponse> {
        const response = await t.invoke<TorrentPropertiesEnvelope>('get_torrent_properties', { hash });
        return response.properties;
      },
      async getTrackers(hash: string): Promise<TorrentTrackersResponse> {
        const response = await t.invoke<TorrentTrackersEnvelope>('get_torrent_trackers', { hash });
        return response.trackers;
      },
    },
    transfer: {
      async getInfo(): Promise<TransferInfoResponse> {
        return t.invoke('get_transfer_info');
      },
      async getSpeedLimitsMode(): Promise<SpeedLimitsModeResponse> {
        return t.invoke('get_speed_limits_mode');
      },
      async getSpeedLimits(): Promise<SpeedLimitsResponse> {
        return t.invoke('get_speed_limits');
      },
      async setSpeedLimits(limits: SpeedLimits, sessionGeneration: number): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('set_speed_limits', { limits, sessionGeneration });
      },
      getDownloadLimit: () => t.invoke<DownloadLimitResponse>('get_download_limit'),
      setDownloadLimit: (limit: number) => t.invoke<OperationResponse>('set_download_limit', { limit }),
      getUploadLimit: () => t.invoke<UploadLimitResponse>('get_upload_limit'),
      setUploadLimit: (limit: number) => t.invoke<OperationResponse>('set_upload_limit', { limit }),
      async setSessionPaused(paused: boolean): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('set_session_paused', { paused });
      },
      async toggleSpeedLimitsMode(): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('toggle_speed_limits_mode');
      },
      async banPeers(peers: string[]): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('ban_peers', { peers });
      },
      async getCookies(): Promise<unknown> {
        return t.invoke('get_cookies');
      },
      async setCookies(url: string, cookies: string): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('set_cookies', { url, cookies });
      },
    },
    categories: {
      async getCategories(): Promise<CategoriesResponse> {
        return t.invoke('get_categories');
      },
      async createCategory(category: string, savePath = ''): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('create_category', { category, savePath });
      },
      async editCategory(category: string, savePath: string): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('edit_category', { category, savePath });
      },
      async removeCategories(categories: string[]): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('remove_categories', { categories });
      },
    },
    tags: {
      addTorrentTags,
      removeTorrentTags,
      async getTags(): Promise<TagsResponse> {
        return t.invoke('get_tags');
      },
      async createTags(tags: string[]): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('create_tags', { tags });
      },
      async deleteTags(tags: string[]): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('delete_tags', { tags });
      },
    },
    application: {
      async getPreferences(): Promise<PreferencesResponse> {
        return t.invoke('get_preferences');
      },
      async setPreferences(prefs: Partial<Preferences>): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('set_preferences', { prefs });
      },
      async getFreeSpaceAtPath(path: string): Promise<FreeSpaceResponse> {
        return t.invoke('get_free_space_at_path', { path });
      },

      async getDefaultSavePath(): Promise<DefaultSavePathResponse> {
        return t.invoke('get_default_save_path');
      },
      async shutdown(): Promise<OperationResponse> {
        return t.invoke<OperationResponse>('shutdown_server');
      },
    },
  };
}

// qBittorrent matches these case-sensitively and reads unknown values as an explicit None.
const STOP_CONDITIONS = { none: 'None', metadata: 'MetadataReceived', files: 'FilesChecked' } as const;

// Map frontend option names to the Rust IPC struct fields.
export function toNativeAddTorrentOptions(options: AddTorrentOptions) {
  return {
    urls: options.urls,
    torrent_files: options.torrentFiles,
    delete_source_files_after_add: options.deleteSourceFilesAfterAdd,
    savepath: options.savepath,
    category: options.category,
    tags: options.tags,
    skip_checking: options.skip_checking,
    paused: options.paused,
    root_folder: options.root_folder,
    rename: options.rename,
    upLimit: options.up_limit,
    dlLimit: options.dl_limit,
    ratioLimit: options.ratio_limit,
    seedingTimeLimit: options.seeding_time_limit,
    autoTMM: options.auto_tmm,
    sequentialDownload: options.sequential_download,
    firstLastPiecePrio: options.first_last_piece_prio,
    contentLayout: options.content_layout,
    stopCondition: options.stop_condition && STOP_CONDITIONS[options.stop_condition],
    addToTop: options.add_to_top,
  };
}

// -----------------------------------------------------------------------------
// Server helpers (shared between desktop and mobile)
// -----------------------------------------------------------------------------

export function createServerHelpers(t: Transport) {
  async function listServers(): Promise<SavedServerSummary[]> {
    return t.invoke<SavedServerSummary[]>('list_servers');
  }

  async function getActiveServer(): Promise<SavedServerSummary | null> {
    return t.invoke<SavedServerSummary | null>('get_active_server');
  }

  async function addServer(input: AddServerInput): Promise<SavedServerSummary> {
    return t.invoke<SavedServerSummary>('add_server', { input });
  }

  async function updateServer(input: UpdateServerInput): Promise<SavedServerSummary> {
    return t.invoke<SavedServerSummary>('update_server', { input });
  }

  async function removeServer(serverId: string): Promise<void> {
    return t.invoke<void>('remove_server', { serverId });
  }

  async function selectServer(serverId: string): Promise<void> {
    return t.invoke<void>('select_server', { serverId });
  }

  async function normalizeServerUrl(input: { url: string; defaultScheme?: string }): Promise<{ normalized: string }> {
    return t.invoke<{ normalized: string }>('normalize_server_url_cmd', { input });
  }

  return {
    listServers,
    getActiveServer,
    addServer,
    updateServer,
    removeServer,
    selectServer,
    normalizeServerUrl,
  };
}

// -----------------------------------------------------------------------------
// QB Client helpers (shared search/RSS/logout)
// -----------------------------------------------------------------------------

export interface QbClientHelpers {
  getRssItems: () => Promise<RSSItemsResponse>;
  getRssRules: () => Promise<RSSRulesResponse>;
  addRssFeed: (path: string, url: string) => Promise<OperationResponse>;
  setRssFeedUrl: (path: string, url: string) => Promise<OperationResponse>;
  removeRssItem: (path: string) => Promise<OperationResponse>;
  setRssRule: (ruleName: string, rule: RssRuleInput) => Promise<OperationResponse>;
  renameRssRule: (ruleName: string, newRuleName: string) => Promise<OperationResponse>;
  cloneRssRule: (sourceName: string, cloneName: string) => Promise<OperationResponse>;
  removeRssRule: (ruleName: string) => Promise<OperationResponse>;
  logout: () => Promise<OperationResponse>;
  startSearch: (query: string, plugins: string, category: string) => Promise<{ id: number }>;
  stopSearch: (id: number) => Promise<OperationResponse>;
  // Rust-owned: T141.2 added qb_core DTO parsers behind the search read
  // commands. The bridge now exposes typed shapes instead of `unknown` so
  // consumers can drop wire-shape defensive normalization.
  getSearchStatus: (id?: number) => Promise<SearchStatus[]>;
  getSearchResults: (id: number, limit?: number, offset?: number) => Promise<SearchResults>;
  deleteSearch: (id: number) => Promise<OperationResponse>;
  getSearchPlugins: () => Promise<SearchPlugin[]>;
  installSearchPlugin: (sources: string) => Promise<OperationResponse>;
  uninstallSearchPlugin: (names: string) => Promise<OperationResponse>;
  enableSearchPlugin: (names: string, enable: boolean) => Promise<OperationResponse>;
  updateSearchPlugins: () => Promise<OperationResponse>;
}

export function createQbClientHelpers(t: Transport): QbClientHelpers {
  return {
    getRssItems: () =>
      // T142.3: qb-tauri now returns a real session-scoped envelope
      // ({ session_generation, server_id, items }) with typed
      // `RssItem[]` rows, so we forward the typed response directly
      // instead of synthesizing `session_generation: 0, server_id: null`.
      t.invoke<RSSItemsResponse>('get_rss_items'),
    getRssRules: () =>
      // T142.3: same as `getRssItems` above — qb-tauri now returns a real
      // session-scoped envelope with typed `RssRule[]` rows, so the
      // bridge forwards the typed response directly.
      t.invoke<RSSRulesResponse>('get_rss_rules'),
    addRssFeed: (path, url) =>
      t.invoke<OperationResponse>('add_rss_feed', { path, url }),
    setRssFeedUrl: (path, url) =>
      t.invoke<OperationResponse>('set_rss_feed_url', { path, url }),
    removeRssItem: (path) =>
      t.invoke<OperationResponse>('remove_rss_item', { path }),
    setRssRule: (ruleName, rule) =>
      t.invoke<OperationResponse>('set_rss_rule', { ruleName, ruleDef: JSON.stringify(rule) }),
    renameRssRule: (ruleName, newRuleName) =>
      t.invoke<OperationResponse>('rename_rss_rule', { ruleName, newRuleName }),
    cloneRssRule: (sourceName, cloneName) =>
      t.invoke<OperationResponse>('clone_rss_rule', { sourceName, cloneName }),
    removeRssRule: (ruleName) =>
      t.invoke<OperationResponse>('remove_rss_rule', { ruleName }),
    logout: () => t.invoke<OperationResponse>('logout'),
    startSearch: (query, plugins, category) =>
      t.invoke<{ id: number }>('start_search', { query, plugins, category }),
    stopSearch: (id) => t.invoke<OperationResponse>('stop_search', { id }),
    getSearchStatus: (id?: number) =>
      t.invoke<SearchStatus[]>('get_search_status', { id: id ?? null }),
    getSearchResults: (id, limit?: number, offset?: number) =>
      t.invoke<SearchResults>('get_search_results', {
        id,
        limit: limit ?? null,
        offset: offset ?? null,
      }),
    deleteSearch: (id) => t.invoke<OperationResponse>('delete_search', { id }),
    getSearchPlugins: () => t.invoke<SearchPlugin[]>('get_search_plugins'),
    installSearchPlugin: (sources) =>
      t.invoke<OperationResponse>('install_search_plugin', { sources }),
    uninstallSearchPlugin: (names) =>
      t.invoke<OperationResponse>('uninstall_search_plugin', { names }),
    enableSearchPlugin: (names, enable) =>
      t.invoke<OperationResponse>('enable_search_plugin', { names, enable }),
    updateSearchPlugins: () => t.invoke<OperationResponse>('update_search_plugins'),
  };
}

// ---------------------------------------------------------------------------
// Rust-owned sync helpers (T130)
// ---------------------------------------------------------------------------

export interface SyncHelpers {
  getMaindataSnapshot: () => Promise<MaindataSnapshotResponse>;
  getMaindataSyncStatus: () => Promise<MaindataSyncHealth>;
  startMaindataSync: () => Promise<void>;
  stopMaindataSync: (serverId: string) => Promise<void>;
  /**
   * Rust-owned: add a listener for maindata sync change events.
   * Returns a synchronous unsubscribe function that is safe to call before
   * the async listener registration resolves.
   */
  addMaindataSyncListener(
    handler: (event: MaindataSyncChangedEvent) => void
  ): () => void;
}

export function createSyncHelpers(t: Transport): SyncHelpers {
  return {
    getMaindataSnapshot: () => t.invoke<MaindataSnapshotResponse>('get_maindata_snapshot'),
    getMaindataSyncStatus: () => t.invoke<MaindataSyncHealth>('get_maindata_sync_status'),
    startMaindataSync: () => t.invoke<void>('start_maindata_sync'),
    stopMaindataSync: (serverId: string) => t.invoke<void>('stop_maindata_sync', { serverId }),
    addMaindataSyncListener(handler) {
      // Wrapper must be synchronous so callers can unsubscribe before the async
      // listen() registration completes.
      let unsubscribeFn: (() => void) | null = null;
      let settled = false;

      // Register the listener asynchronously. Attach a rejection handler so a
      // failed transport.listen() surfaces as a best-effort warning instead of
      // becoming an unhandled promise rejection (T136 advisory).
      t.listen<MaindataSyncChangedEvent>('maindata-sync-changed', handler).then(
        (unlisten) => {
          if (!settled) {
            // Registration completed before unsubscribe was called — wire up the real unlisten
            unsubscribeFn = unlisten;
          }
          // else: unsubscribe() was called before registration resolved — discard unlisten
        },
        (error: unknown) => {
          // Registration failed. Log deliberately so the rejection is handled
          // but does not crash the host. Unsubscribe remains a no-op for this
          // listener because there is nothing to detach on the transport side.
          console.warn(
            '[bridge] maindata sync listener registration failed',
            error
          );
        }
      );

      // Synchronous unsubscribe function — safe to call before listen() resolves
      return () => {
        settled = true;
        if (unsubscribeFn) {
          unsubscribeFn();
        }
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Rust-owned workspace view helpers (P2.3-TS)
//
// Mirrors the `addMaindataSyncListener` synchronous-unsubscribe pattern:
// callers must be able to unsubscribe before the async listen()
// registration resolves (e.g. effect cleanup that runs immediately on
// teardown). The wrapper captures a single unlisten handle and discards
// it if unsubscribe fires before registration completes.
// ---------------------------------------------------------------------------

export interface WorkspaceViewHelpers {
  /**
   * Rust-owned: set the active workspace view request and return the
   * computed view inline. Triggers a recompute against the current
   * maindata snapshot; the `workspace-view-changed` event is emitted only
   * when the recomputed view differs from the cached one.
   */
  setWorkspaceView: (request: WorkspaceViewRequest) => Promise<WorkspaceView>;
  /**
   * Rust-owned: return the cached last workspace view, or `null` if none
   * has been computed. Does not trigger a recompute.
   */
  getWorkspaceView: () => Promise<WorkspaceView | null>;
  /**
   * Rust-owned: add a listener for `workspace-view-changed` events.
   * Returns a synchronous unsubscribe function that is safe to call
   * before the async listener registration resolves.
   */
  addWorkspaceViewListener: (handler: (event: WorkspaceView) => void) => () => void;
}

export function createWorkspaceViewHelpers(t: Transport): WorkspaceViewHelpers {
  return {
    setWorkspaceView: (request) =>
      t.invoke<WorkspaceView>('set_workspace_view', { request }),
    getWorkspaceView: () => t.invoke<WorkspaceView | null>('get_workspace_view'),
    addWorkspaceViewListener(handler) {
      // Synchronous unsubscribe wrapper — see `createSyncHelpers` for the
      // shared pattern. Captures the async unlisten handle so callers can
      // tear down the subscription even if registration is still pending.
      let unsubscribeFn: (() => void) | null = null;
      let settled = false;

      t.listen<WorkspaceView>('workspace-view-changed', handler).then(
        (unlisten) => {
          if (!settled) {
            unsubscribeFn = unlisten;
          }
          // else: unsubscribe() fired before listen() resolved — drop the handle
        },
        (error: unknown) => {
          // Best-effort warning so a failed registration does not become an
          // unhandled promise rejection (T136 advisory).
          console.warn(
            '[bridge] workspace view listener registration failed',
            error
          );
        }
      );

      return () => {
        settled = true;
        if (unsubscribeFn) {
          unsubscribeFn();
        }
      };
    },
  };
}
