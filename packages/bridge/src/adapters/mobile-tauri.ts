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
} from '../sharedBridge';
import type { TorrentFilesResponse, TorrentFilesEnvelope } from '../types';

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

  // Return the adapter object
  return {
    capabilities: MOBILE_CAPABILITIES,

    ...session,
    ...common,

    torrents: {
      ...common.torrents,
      getFiles: getTorrentFiles,
    },

    servers: {
      ...servers,
      sessionSwitchServerById: session.sessionSwitchServerById,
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
