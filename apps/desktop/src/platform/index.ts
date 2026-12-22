import { save } from '@tauri-apps/plugin-dialog';
import { createStorage } from '@taurent/bridge/platform';

export { pickTorrentFiles } from '@taurent/bridge/platform';

export const storage = createStorage('.settings.dat');

export async function pickSavePath(defaultName: string): Promise<string | null> {
  const path = await save({
    defaultPath: defaultName,
    filters: [
      {
        name: 'Torrent',
        extensions: ['torrent'],
      },
    ],
  });
  return path ?? null;
}
