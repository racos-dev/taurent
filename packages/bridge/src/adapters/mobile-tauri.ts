// Mobile Tauri bridge adapter
import { createTauriTransport } from '../transport/tauriTransport';
import type { Transport } from '../transport/transport';
import type { MobileBridge } from '../contracts/interfaces';

import { MOBILE_CAPABILITIES } from '../contracts/capabilities';
import {
  createCommonCommandHelpers,
  createSessionHelpers,
  createServerHelpers,
  createQbClientHelpers,
  createSyncHelpers,
  createWorkspaceViewHelpers,
  toNativeAddTorrentOptions,
} from '../sharedBridge';
import type {
  OperationResponse,
  TorrentFilesResponse,
  TorrentFilesEnvelope,
  AddTorrentOptions,
  DownloadLimitResponse,
  UploadLimitResponse,
} from '../types';

/**
 * Creates a mobile Tauri bridge adapter with an optional injected transport.
 * If no transport is provided, uses the default Tauri transport.
 *
 * Injection lets tests pass a mock transport.
 */
export function createMobileTauriBridge(transport?: Transport): MobileBridge {
  const t = transport ?? createTauriTransport();

  // Shared helpers
  const common = createCommonCommandHelpers(t);
  const session = createSessionHelpers(t);
  const servers = createServerHelpers(t);
  const qb = createQbClientHelpers(t);
  const sync = createSyncHelpers(t);
  const workspaceView = createWorkspaceViewHelpers(t);

  async function getTorrentFiles(hash: string): Promise<TorrentFilesResponse> {
    const response = await t.invoke<TorrentFilesEnvelope>('get_torrent_files', { hash });
    return response.files;
  }

  async function addTorrent(options: AddTorrentOptions): Promise<OperationResponse> {
    return t.invoke<OperationResponse>('add_torrent', {
      options: toNativeAddTorrentOptions(options),
    });
  }

  async function createCategory(name: string, savePath?: string): Promise<OperationResponse> {
    return t.invoke<OperationResponse>('create_category', { name, savePath: savePath ?? null });
  }

  async function setGlobalDownloadLimit(limit: number): Promise<OperationResponse> {
    return t.invoke<OperationResponse>('set_global_download_limit', { limit });
  }

  async function setGlobalUploadLimit(limit: number): Promise<OperationResponse> {
    return t.invoke<OperationResponse>('set_global_upload_limit', { limit });
  }

  async function getGlobalDownloadLimit(): Promise<DownloadLimitResponse> {
    return t.invoke<DownloadLimitResponse>('get_global_download_limit');
  }

  async function getGlobalUploadLimit(): Promise<UploadLimitResponse> {
    return t.invoke<UploadLimitResponse>('get_global_upload_limit');
  }

  async function setCategory(hashes: string[], category: string): Promise<OperationResponse> {
    return t.invoke<OperationResponse>('set_category', { hashes, category });
  }

  async function addTags(hashes: string[], tags: string[]): Promise<OperationResponse> {
    return t.invoke<OperationResponse>('add_tags', { hashes, tags: tags.join(',') });
  }

  async function removeTags(hashes: string[], tags: string[]): Promise<OperationResponse> {
    return t.invoke<OperationResponse>('remove_tags', { hashes, tags: tags.join(',') });
  }

  // Return the adapter object
  return {
    capabilities: MOBILE_CAPABILITIES,

    ...session,

    torrents: {
      ...common.torrents,
      getFiles: getTorrentFiles,
      addTorrent,
      setCategory,
      addTags,
      removeTags,
    },

    transfer: {
      ...common.transfer,
      getDownloadLimit: getGlobalDownloadLimit,
      setDownloadLimit: setGlobalDownloadLimit,
      getUploadLimit: getGlobalUploadLimit,
      setUploadLimit: setGlobalUploadLimit,
    },

    categories: {
      ...common.categories,
      createCategory,
    },

    tags: {
      ...common.tags,
      addTorrentTags: addTags,
      removeTorrentTags: removeTags,
    },

    application: {
      ...common.application,
    },

    servers: {
      ...servers,
      sessionSwitchServerById: session.sessionSwitchServerById,
      async normalizeServerUrl(input: { url: string; defaultScheme?: string }): Promise<{ normalized: string }> {
        return t.invoke('normalize_server_url_cmd', { input });
      },
    },

    qBClient: {
      ...qb,
      ...sync,
      ...workspaceView,
    },
  };
}

/**
 * Mobile Tauri bridge adapter - uses default Tauri transport.
 * Use createMobileTauriBridge(transport?) for custom transport injection.
 */
export const BridgeAdapter = createMobileTauriBridge();
