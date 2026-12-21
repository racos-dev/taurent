import type { Torrent } from '../types/qbittorrent';
import type { StatusType } from '../components/StatusBadge/types';

export type TorrentDisplayStatus =
  | 'downloading'
  | 'seeding'
  | 'paused'
  | 'completed'
  | 'error'
  | 'checking'
  | 'moving'
  | 'queued';

const STATE_TO_DISPLAY_STATUS: Record<string, TorrentDisplayStatus> = {
  error: 'error',
  missingFiles: 'error',
  uploading: 'seeding',
  stoppedUP: 'completed',
  queuedUP: 'queued',
  stalledUP: 'seeding',
  checkingUP: 'checking',
  forcedUP: 'seeding',
  allocating: 'checking',
  downloading: 'downloading',
  metaDL: 'downloading',
  stoppedDL: 'paused',
  queuedDL: 'queued',
  stalledDL: 'downloading',
  checkingDL: 'checking',
  forcedDL: 'downloading',
  checkingResumeData: 'checking',
  moving: 'moving',
  unknown: 'error',
};

export const getTorrentDisplayStatus = (torrent: Torrent): TorrentDisplayStatus => {
  return STATE_TO_DISPLAY_STATUS[torrent.state] || 'error';
};

export type TorrentDetailedStateKey =
  | 'status.allocating'
  | 'status.checking'
  | 'status.checkingResume'
  | 'status.downloading'
  | 'status.downloadingMetadata'
  | 'status.error'
  | 'status.forcedDownload'
  | 'status.forcedUpload'
  | 'status.missingFiles'
  | 'status.moving'
  | 'status.paused'
  | 'status.queued'
  | 'status.seeding'
  | 'status.stalled'
  | 'status.unknown';

export const TORRENT_DETAILED_STATE_KEYS: Record<string, TorrentDetailedStateKey> = {
  error: 'status.error', missingFiles: 'status.missingFiles', uploading: 'status.seeding',
  stoppedUP: 'status.paused', queuedUP: 'status.queued', stalledUP: 'status.stalled',
  checkingUP: 'status.checking', forcedUP: 'status.forcedUpload', allocating: 'status.allocating',
  downloading: 'status.downloading', metaDL: 'status.downloadingMetadata', stoppedDL: 'status.paused',
  queuedDL: 'status.queued', stalledDL: 'status.stalled', checkingDL: 'status.checking',
  forcedDL: 'status.forcedDownload', checkingResumeData: 'status.checkingResume', moving: 'status.moving',
  unknown: 'status.unknown',
};

export function localizeTorrentDetailedState(
  state: string,
  translate: (key: TorrentDetailedStateKey) => string,
): string {
  const key = TORRENT_DETAILED_STATE_KEYS[state];
  return key ? translate(key) : state;
}

/**
 * Maps TorrentDisplayStatus to StatusType for use with StatusBadge.
 * 'queued' is not in StatusType, so it maps to 'inactive'.
 */
export const toStatusBadgeStatus = (status: TorrentDisplayStatus): StatusType => {
  if (status === 'queued') return 'inactive';
  return status as StatusType;
};

/**
 * Returns Tailwind color classes for a given torrent display status.
 * Supports 'badge', 'progress', and 'bar' variants.
 *
 * Uses dedicated status tokens matching StatusBadge to ensure visual consistency
 * across all themes. Uses pre-defined -15 alpha variant tokens instead of
 * Tailwind opacity modifiers because status tokens are plain var(--color-*) values
 * without rgb channels. Border uses base status color (no alpha) matching StatusBadge.
 */
export const getStatusColorClass = (
  status: TorrentDisplayStatus,
  variant: 'badge' | 'progress' | 'bar'
): string => {
  switch (status) {
    case 'downloading':
      return variant === 'badge'
        ? 'border-status-downloading bg-status-downloading-15 text-status-downloading'
        : 'bg-status-downloading';
    case 'seeding':
    case 'completed':
      return variant === 'badge'
        ? 'border-status-seeding bg-status-seeding-15 text-status-seeding'
        : 'bg-status-seeding';
    case 'error':
      return variant === 'badge'
        ? 'border-error bg-error-20 text-error'
        : 'bg-error';
    case 'checking':
    case 'moving':
      return variant === 'badge'
        ? 'border-status-checking bg-status-checking-15 text-status-checking'
        : 'bg-status-checking';
    case 'paused':
    case 'queued':
    default:
      return variant === 'badge'
        ? 'border-status-paused bg-status-paused-15 text-status-paused'
        : 'bg-status-paused';
  }
};
