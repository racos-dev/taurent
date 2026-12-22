import { QueryClient } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { categoriesKey, torrentPropertiesKey } from '../../query/keys';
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
  for (const resource of ['torrents', 'transfer', 'torrent-detail']) send(resource);
  expect(invalidate).not.toHaveBeenCalled();
  expect(warn).not.toHaveBeenCalled();

  send('categories', 1);
  expect(invalidated()).toEqual([false, true, false]);
  send('categories');
  expect(invalidated()).toEqual([true, true, false]);
});
