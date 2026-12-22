import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createStorage, pickTorrentFiles } from './platform';

const { load, open } = vi.hoisted(() => ({ load: vi.fn(), open: vi.fn() }));

vi.mock('@tauri-apps/plugin-store', () => ({ Store: { load } }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open }));

describe('createStorage', () => {
  const store = { get: vi.fn(), set: vi.fn(), delete: vi.fn(), save: vi.fn() };

  beforeEach(() => {
    vi.resetAllMocks();
    load.mockResolvedValue(store);
  });

  it('shares one load across concurrent reads and keeps the loaded store', async () => {
    const storage = createStorage('.settings.dat');
    store.get.mockResolvedValueOnce('plain').mockResolvedValueOnce({ enabled: true }).mockResolvedValueOnce('');

    await expect(Promise.all([storage.getItem('name'), storage.getItem('options')]))
      .resolves.toEqual(['plain', '{"enabled":true}']);
    await expect(storage.getItem('empty')).resolves.toBeNull();
    expect(load).toHaveBeenCalledExactlyOnceWith('.settings.dat', { autoSave: false, defaults: {} });
  });

  it('returns null on load failure and retries on the next operation', async () => {
    const storage = createStorage('settings.json');
    load.mockRejectedValueOnce(new Error('load failed'));

    await expect(storage.getItem('sort')).resolves.toBeNull();
    await storage.setItem('sort', 'name');
    expect(load).toHaveBeenCalledTimes(2);
    expect(store.set).toHaveBeenCalledWith('sort', 'name');
    expect(store.save).toHaveBeenCalledTimes(1);

    await storage.deleteItem('sort');
    expect(store.delete).toHaveBeenCalledWith('sort');
    expect(store.save).toHaveBeenCalledTimes(2);
  });

  it('propagates save failures for writes and deletions', async () => {
    const storage = createStorage('settings.json');
    store.save.mockRejectedValue(new Error('save failed'));

    await expect(storage.setItem('sort', 'name')).rejects.toThrow('save failed');
    await expect(storage.deleteItem('sort')).rejects.toThrow('save failed');
  });
});

describe('pickTorrentFiles', () => {
  it.each([
    { selected: null, expected: [] },
    { selected: 'one.torrent', expected: ['one.torrent'] },
    { selected: ['one.TORRENT', 'two.torrent.txt', 'three.torrent'], expected: ['one.TORRENT', 'three.torrent'] },
  ])('handles $selected', async ({ selected, expected }) => {
    open.mockResolvedValueOnce(selected);

    await expect(pickTorrentFiles()).resolves.toEqual(expected);
    expect(open).toHaveBeenCalledWith({
      multiple: true,
      filters: [{ name: 'Torrent', extensions: ['torrent'] }],
    });
  });
});
