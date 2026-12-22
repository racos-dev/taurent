// Shared transfer hooks — renderer-only, bridge-agnostic.
//
// These hooks own the React Query mutation lifecycle and invalidation
// logic. They accept injected mutation functions so callers provide the
// bridge adapter at the call site.
//
//   const { toggleSpeedLimitsMode } = useToggleSpeedLimitsMode({
//     scope: { serverId, sessionGeneration, isConnected },
//     mutationFn: () => BridgeAdapter.transfer.toggleSpeedLimitsMode(),
//   });

import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { QueryScope } from '../query/scope';
import { invalidateTransferInfo, invalidateTorrentPeers } from '../query/invalidation';

// ---------------------------------------------------------------------------
// Global speed limits
// ---------------------------------------------------------------------------

/** Global limits in bytes per second (0 = unlimited). An omitted direction is left unchanged. */
export interface GlobalSpeedLimits {
  download?: number;
  upload?: number;
}

/** Maps limits to their normal or alternative preference keys. */
export function speedLimitPreferences({ download, upload }: GlobalSpeedLimits, alternative: boolean) {
  return {
    ...(download !== undefined && { [alternative ? 'alt_dl_limit' : 'dl_limit']: download }),
    ...(upload !== undefined && { [alternative ? 'alt_up_limit' : 'up_limit']: upload }),
  };
}

export interface SpeedLimitsTransferApi {
  setDownloadLimit: (limit: number) => Promise<unknown>;
  setUploadLimit: (limit: number) => Promise<unknown>;
  setPreferences: (prefs: Record<string, number>) => Promise<unknown>;
}

/** Desktop write path: transfer endpoints for normal limits, preferences for alternative ones. */
export async function setSpeedLimitsViaTransfer(
  limits: GlobalSpeedLimits,
  alternative: boolean,
  api: SpeedLimitsTransferApi,
): Promise<void> {
  if (alternative) {
    await api.setPreferences(speedLimitPreferences(limits, true));
    return;
  }
  await Promise.all([
    limits.download === undefined ? undefined : api.setDownloadLimit(limits.download),
    limits.upload === undefined ? undefined : api.setUploadLimit(limits.upload),
  ]);
}

// ---------------------------------------------------------------------------
// Speed limits mode
// ---------------------------------------------------------------------------

/**
 * Options for speed limits mode mutation hooks.
 */
export interface UseSpeedLimitsModeMutationOptions {
  scope: QueryScope;
  mutationFn: () => Promise<unknown>;
  onSuccess?: () => void;
  onMutate?: () => unknown;
  onError?: (err: Error, variables: void, context: unknown) => void;
}

/**
 * Hook for toggling the alternative speed limits mode on/off.
 */
export function useToggleSpeedLimitsMode({
  scope,
  mutationFn,
  onSuccess,
  onMutate,
  onError,
}: UseSpeedLimitsModeMutationOptions) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn,
    onMutate,
    onError,
    onSuccess: () => {
      invalidateTransferInfo(queryClient, scope);
      onSuccess?.();
    },
  });
}

// ---------------------------------------------------------------------------
// Ban peers
// ---------------------------------------------------------------------------

/**
 * Options for banning peers.
 */
export interface UseBanPeersOptions {
  scope: QueryScope;
  mutationFn: (peers: string[]) => Promise<unknown>;
  onSuccess?: () => void;
}

/**
 * Ban-peers mutation wrapper that also invalidates the torrent's peers query.
 * Use this when banning peers from within a torrent detail context where the
 * peers list is actively being polled.
 *
 * @param hash - The torrent hash whose peers should be invalidated after ban.
 */
export function useBanPeersWithPeerInvalidation({
  scope,
  mutationFn,
  hash,
  onSuccess,
}: UseBanPeersOptions & { hash: string }) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn,
    onSuccess: () => {
      invalidateTransferInfo(queryClient, scope);
      if (hash) {
        invalidateTorrentPeers(queryClient, scope, hash);
      }
      onSuccess?.();
    },
  });
}

// ---------------------------------------------------------------------------
// Add peers
// ---------------------------------------------------------------------------

/**
 * Options for adding peers to a torrent.
 */
export interface UseAddPeersOptions {
  scope: QueryScope;
  /** Adds the given peers (`host:port`) to the torrent identified by `hash`. */
  mutationFn: (peers: string[]) => Promise<unknown>;
  onSuccess?: () => void;
}

/**
 * Hook for manually adding peers to a torrent.
 *
 * Maps to qBittorrent's `torrents/addPeers`. On success it invalidates the
 * torrent's peers query so the newly added peers surface in the peers list.
 *
 * @param hash - The torrent hash whose peers should be invalidated after add.
 */
export function useAddPeersWithPeerInvalidation({
  scope,
  mutationFn,
  hash,
  onSuccess,
}: UseAddPeersOptions & { hash: string }) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn,
    onSuccess: () => {
      if (hash) {
        invalidateTorrentPeers(queryClient, scope, hash);
      }
      onSuccess?.();
    },
  });
}
