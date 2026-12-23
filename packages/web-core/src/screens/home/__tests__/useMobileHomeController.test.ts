import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { initializeLocalization } from '@taurent/shared/i18n';
import type { Torrent } from '@taurent/shared/types/qbittorrent';
import { useTorrentDetailController } from '../../torrent-detail/useTorrentDetailController';
import { useHomeScreenController } from '../useHomeScreenController';
import { useMobileHomeController } from '../useMobileHomeController';

it('counts visible torrents and keeps invalid tracker text in localized filter chips', async () => {
  await initializeLocalization();
  const { result } = renderHook(() =>
    useMobileHomeController({
      torrents: [{ hash: 'a' }, { hash: 'b' }] as Torrent[],
      statusFilter: 'downloading',
      category: 'Linux',
      tag: 'iso',
      tracker: 'invalid tracker',
      search: 'debian',
    }),
  );

  expect(result.current.resultCount).toBe(2);
  expect(result.current.summaryItems).toEqual([
    { label: 'Downloading', tone: 'primary' },
    { label: 'Category: Linux' },
    { label: 'Tag: iso' },
    { label: 'Tracker: invalid tracker' },
    { label: 'Search: debian' },
  ]);
});

it('keeps the original deletion targets for late confirmations after a session switch', async () => {
  const idle = { isPending: false, mutateAsync: vi.fn() };
  const remove = vi.fn().mockResolvedValue(undefined);
  const actions = {
    pause: idle, resume: idle, recheck: idle, reannounce: idle, setForceStart: idle,
    setCategory: idle, addTags: idle, removeTags: idle, delete: { isPending: false, mutateAsync: remove },
  };
  const { result, rerender } = renderHook((sessionGeneration) => ({
    home: useHomeScreenController({
      selectedHashes: new Set(sessionGeneration === 1 ? ['abc', 'def'] : ['abc']),
      sessionGeneration, actions, clearSelection: vi.fn(),
    }),
    detail: useTorrentDetailController({
      hash: 'abc', sessionGeneration, actions, torrent: null, files: null, displayStatus: null,
      addTrackerMutation: { isPending: false, mutate: vi.fn() }, onNavigateBack: vi.fn(),
    }),
  }), { initialProps: 1 });

  act(() => {
    result.current.home.openDeleteDialog();
    result.current.detail.openDeleteDialog();
  });
  expect(result.current.home.showDeleteDialog).toBe(true);
  expect(result.current.detail.deleteTarget).toEqual({ hashes: ['abc'], sessionGeneration: 1 });
  rerender(2);
  expect(result.current.home.showDeleteDialog).toBe(false);
  expect(result.current.detail.deleteTarget).toBeNull();

  await act(async () => {
    await result.current.home.handleDeleteSelection(true);
    await result.current.detail.handleDelete(false);
  });
  expect(remove.mock.calls).toEqual([
    [{ hashes: ['abc', 'def'], deleteFiles: true, sessionGeneration: 1 }],
    [{ hashes: ['abc'], deleteFiles: false, sessionGeneration: 1 }],
  ]);
});
