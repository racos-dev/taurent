import { createElement, type ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { useSpeedLimits } from '../../hooks/useTransfer';
import {
  buildRSSItemsKey,
  buildRSSRulesKey,
  buildSpeedLimitsKey,
  categoriesKey,
  preferencesKey,
  torrentPropertiesKey,
} from '../../query/keys';
import { handleResourceInvalidated } from '../resourceInvalidation';

it('evicts only the named session, and nothing for live maindata resources', () => {
  const client = new QueryClient();
  const current = { serverId: 'one', sessionGeneration: 2, isConnected: true };
  const stale = { ...current, sessionGeneration: 1 };
  const keys = [categoriesKey(current), categoriesKey(stale), torrentPropertiesKey(current, 'a')];
  for (const key of keys) client.setQueryData(key, []);
  const invalidated = () => keys.map((key) => client.getQueryState(key)?.isInvalidated);
  const send = (resource: string, session_generation = 2) =>
    handleResourceInvalidated(client, { server_id: 'one', session_generation, resource });

  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const warn = vi.spyOn(console, 'warn');
  for (const resource of ['torrents', 'torrent-detail']) send(resource);
  expect(invalidate).not.toHaveBeenCalled();
  expect(warn).not.toHaveBeenCalled();

  send('categories', 1);
  expect(invalidated()).toEqual([false, true, false]);
  send('categories');
  expect(invalidated()).toEqual([true, true, false]);
});

it('refreshes transfer and RSS caches of the event scope only, after a server switch', () => {
  const client = new QueryClient();
  const scopes = [
    { serverId: 'two', sessionGeneration: 3, isConnected: true },
    { serverId: 'one', sessionGeneration: 2, isConnected: true },
    { serverId: 'two', sessionGeneration: 2, isConnected: true },
  ];
  const keys = scopes.map(({ serverId, sessionGeneration }, i) => [
    buildSpeedLimitsKey(serverId, sessionGeneration),
    preferencesKey(scopes[i]),
    buildRSSItemsKey(serverId, sessionGeneration),
    buildRSSRulesKey(serverId, sessionGeneration),
  ]);
  for (const key of keys.flat()) client.setQueryData(key, []);
  const invalidated = () => keys.map((scope) => scope.map((key) => client.getQueryState(key)?.isInvalidated));
  const send = (resource: string) =>
    handleResourceInvalidated(client, { server_id: 'two', session_generation: 3, resource });
  const untouched = [false, false, false, false];

  send('transfer');
  expect(invalidated()).toEqual([[true, true, false, false], untouched, untouched]);
  send('rss');
  expect(invalidated()).toEqual([[true, true, true, true], untouched, untouched]);
});

it.each(['preferences', 'transfer'])('reloads speed limits changed elsewhere (%s), keeping unsaved edits and without polling', async (resource) => {
  const client = new QueryClient();
  let server = { dl_limit: 1, up_limit: 2, alt_dl_limit: 3, alt_up_limit: 4 };
  const bridge = {
    getSpeedLimits: vi.fn(async () => ({ limits: server, session_generation: 1, server_id: 'one' })),
    setSpeedLimits: vi.fn(),
  };
  const { result, unmount } = renderHook(
    () => useSpeedLimits(bridge, { serverId: 'one', sessionGeneration: 1, isConnected: true }),
    { wrapper: ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children) },
  );
  await waitFor(() => expect(result.current.limits).toEqual(server));
  act(() => result.current.setLimit('dl_limit', 100));

  server = { ...server, dl_limit: 10, up_limit: 20 };
  expect(bridge.getSpeedLimits).toHaveBeenCalledTimes(1);
  act(() => handleResourceInvalidated(client, { server_id: 'one', session_generation: 1, resource }));

  await waitFor(() => expect(result.current.limits).toEqual({ ...server, dl_limit: 100 }));
  expect(bridge.getSpeedLimits).toHaveBeenCalledTimes(2);
  unmount();
});
