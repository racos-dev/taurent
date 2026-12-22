import { open } from '@tauri-apps/plugin-dialog';
import { Store } from '@tauri-apps/plugin-store';
import type { PlatformStorage } from '@taurent/shared/platform';

export function createStorage(path: string): PlatformStorage {
  let storePromise: Promise<Store> | undefined;

  function getStore() {
    storePromise ??= Store.load(path, { autoSave: false, defaults: {} }).catch((error) => {
      storePromise = undefined;
      throw error;
    });
    return storePromise;
  }

  return {
    async getItem(key) {
      try {
        const store = await getStore();
        const value = await store.get(key);
        return (typeof value === 'string' ? value : JSON.stringify(value)) || null;
      } catch {
        return null;
      }
    },
    async setItem(key, value) {
      const store = await getStore();
      await store.set(key, value);
      await store.save();
    },
    async deleteItem(key) {
      const store = await getStore();
      await store.delete(key);
      await store.save();
    },
  };
}

export async function pickTorrentFiles(): Promise<string[]> {
  const selected = await open({
    multiple: true,
    filters: [{ name: 'Torrent', extensions: ['torrent'] }],
  });

  if (!selected) return [];

  const files = Array.isArray(selected) ? selected : [selected];
  return files.filter((file) => file.toLowerCase().endsWith('.torrent'));
}
