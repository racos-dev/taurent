import { openDialogHostWindow } from './dialogHostWindow';

export const CONFIRM_DIALOG_WINDOW_CONFIG = {
  route: '/confirm-dialog-window',
  titleKey: 'windows.confirm',
  width: 400,
  height: 200,
  minWidth: 400,
  minHeight: 200,
  resizable: false,
  minimizable: false,
  decorations: true,
  centerOverOpener: true,
} as const;

export async function openConfirmDialogWindow(payload: {
  name: string;
  type: 'category' | 'tag';
} | {
  type: 'rss-import';
  name: string;
  serverId: string;
  sessionGeneration: string;
}): Promise<void> {
  const config = payload.type === 'rss-import'
    ? { ...CONFIRM_DIALOG_WINDOW_CONFIG, height: 260 }
    : CONFIRM_DIALOG_WINDOW_CONFIG;
  await openDialogHostWindow('confirm', config, payload);
}
