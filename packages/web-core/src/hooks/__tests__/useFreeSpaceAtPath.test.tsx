// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { FreeSpaceResponse } from '@taurent/bridge';
import { makeAppCapabilities } from '../../capabilities';
import { createQueryClient } from '../../query/query-client';
import {
  clearHealthStore,
  getProtectedHealth,
  isProtectedRequestDegraded,
  reportProtectedFailure,
} from '../../sync/protectedRequestHealth';
import { useFreeSpaceAtPath } from '../useFreeSpaceAtPath';

const reply = (free_space: number | null): FreeSpaceResponse => ({ session_generation: 1, server_id: 'a', free_space });

function render(supportsFreeSpaceAtPath = true, client = new QueryClient()) {
  const getFreeSpaceAtPath = vi.fn<(path: string) => Promise<FreeSpaceResponse>>();
  const initialProps = { serverId: 'a', path: null as string | null };
  const hook = renderHook(
    ({ serverId, path }) => useFreeSpaceAtPath(
      { getFreeSpaceAtPath },
      {
        serverId,
        sessionGeneration: 1,
        isConnected: true,
        capabilities: makeAppCapabilities({ supportsFreeSpaceAtPath }),
      },
      path,
    ),
    {
      initialProps,
      wrapper: ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children),
    },
  );
  return { ...hook, getFreeSpaceAtPath };
}

describe('useFreeSpaceAtPath', () => {
  it('does not ask older servers or for an unknown destination', () => {
    const unsupported = render(false);
    unsupported.rerender({ serverId: 'a', path: '/data' });
    const unknown = render();
    expect(unsupported.getFreeSpaceAtPath).not.toHaveBeenCalled();
    expect(unknown.getFreeSpaceAtPath).not.toHaveBeenCalled();
    expect(unsupported.result.current).toBeUndefined();
    expect(unknown.result.current).toBeUndefined();
  });

  it('distinguishes zero, unavailable and failure', async () => {
    const { result, rerender, getFreeSpaceAtPath } = render();
    getFreeSpaceAtPath
      .mockResolvedValueOnce(reply(0))
      .mockResolvedValueOnce(reply(null))
      .mockRejectedValueOnce(new Error('offline'));
    rerender({ serverId: 'a', path: '/full' });
    await waitFor(() => expect(result.current).toBe(0));
    rerender({ serverId: 'a', path: '/unknown' });
    await waitFor(() => expect(result.current).toBeNull());
    rerender({ serverId: 'a', path: '/broken' });
    expect(result.current).toBeUndefined();
    await waitFor(() => expect(result.current).toBeNull());
  });

  it('keeps an existing outage and the path out of the log when a lookup fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    clearHealthStore();
    reportProtectedFailure(['tags', 'a', 1], new Error('timeout'));
    reportProtectedFailure(['categories', 'a', 1], new Error('timeout'));
    const { result, rerender, getFreeSpaceAtPath } = render(true, createQueryClient());
    getFreeSpaceAtPath.mockRejectedValue(new Error('timeout'));
    rerender({ serverId: 'a', path: '/secret' });
    await waitFor(() => expect(result.current).toBeNull());
    expect(isProtectedRequestDegraded(getProtectedHealth('a:1'))).toBe(true);
    expect(log).toHaveBeenCalled();
    expect(log.mock.calls.flat().join(' ')).not.toContain('/secret');
    log.mockRestore();
    clearHealthStore();
  });

  it('ignores a late answer for a previous path or server', async () => {
    const { result, rerender, getFreeSpaceAtPath } = render();
    const resolvers: ((value: FreeSpaceResponse) => void)[] = [];
    getFreeSpaceAtPath.mockImplementation(() => new Promise((resolve) => resolvers.push(resolve)));
    rerender({ serverId: 'a', path: '/old' });
    rerender({ serverId: 'a', path: '/new' });
    rerender({ serverId: 'b', path: '/new' });
    await act(async () => resolvers[2](reply(3)));
    await waitFor(() => expect(result.current).toBe(3));
    await act(async () => {
      resolvers[0](reply(1));
      resolvers[1](reply(2));
    });
    expect(result.current).toBe(3);
  });
});
