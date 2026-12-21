import { renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { initializeLocalization } from '@taurent/shared/i18n';
import type { Torrent } from '@taurent/shared/types/qbittorrent';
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
