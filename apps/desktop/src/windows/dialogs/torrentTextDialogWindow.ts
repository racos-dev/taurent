import { openDialogHostWindow } from './dialogHostWindow';

export const TORRENT_TEXT_DIALOG_WINDOW_CONFIG = {
  route: '/torrent-text-dialog-window',
  titleKey: 'windows.torrentDialog',
  width: 400,
  height: 220,
  minWidth: 400,
  minHeight: 220,
  resizable: false,
  minimizable: false,
  decorations: true,
  centerOverOpener: true,
} as const;

export function openTorrentCommentDialogWindow(hash: string, sessionGeneration: number) {
  return openDialogHostWindow('torrent-text', { ...TORRENT_TEXT_DIALOG_WINDOW_CONFIG, height: 300 }, {
    type: 'comment',
    hash,
    sessionGeneration: String(sessionGeneration),
  });
}

type TorrentTextDialogType = 'rename' | 'setLocation';

export async function openTorrentTextDialogWindow(payload: {
  type: TorrentTextDialogType;
  value: string;
  hashes: string[];
}): Promise<void> {
  const serializedPayload = {
    type: payload.type,
    value: payload.value,
    hashes: payload.hashes.join(','),
  };
  await openDialogHostWindow('torrent-text', TORRENT_TEXT_DIALOG_WINDOW_CONFIG, serializedPayload);
}
