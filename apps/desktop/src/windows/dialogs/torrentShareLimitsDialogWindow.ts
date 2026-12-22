import type { Torrent } from '@taurent/shared';
import { openDialogHostWindow } from './dialogHostWindow';

export const TORRENT_SHARE_LIMITS_DIALOG_WINDOW_CONFIG = {
  route: '/torrent-share-limits-dialog-window',
  titleKey: 'windows.shareLimits',
  width: 400,
  height: 680,
  minWidth: 400,
  minHeight: 380,
  resizable: false,
  minimizable: false,
  decorations: true,
  centerOverOpener: true,
} as const;

export async function openTorrentShareLimitsDialogWindow(payload: {
  torrents: Torrent[];
  hashes: string[];
  sessionGeneration: number;
}): Promise<void> {
  const { torrents, hashes, sessionGeneration } = payload;
  const params: Record<string, string> = {
    hashes: hashes.join(','),
    sessionGeneration: String(sessionGeneration),
  };
  if (torrents.some((torrent) => torrent.share_limit_action === 'RemoveWithContent')) {
    params.removal = 'RemoveWithContent';
  } else if (torrents.some((torrent) => torrent.share_limit_action === 'Remove')) {
    params.removal = 'Remove';
  }
  if (torrents.length === hashes.length) {
    for (const key of ['ratio_limit', 'seeding_time_limit', 'inactive_seeding_time_limit', 'share_limit_action', 'share_limits_mode'] as const) {
      const first = torrents[0]?.[key];
      if (first != null && torrents.every((torrent) => torrent[key] === first)) {
        params[key] = String(first);
      }
    }
  }
  await openDialogHostWindow('torrent-share-limits', TORRENT_SHARE_LIMITS_DIALOG_WINDOW_CONFIG, params);
}
