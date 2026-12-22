// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../../query/query-client';
import { useSetSessionPaused } from '../useSetSessionPaused';

function render(setSessionPaused: (paused: boolean) => Promise<unknown>) {
  const client = createQueryClient();
  return renderHook(
    ({ serverId }) => useSetSessionPaused({ setSessionPaused }, { serverId, sessionGeneration: 1, isConnected: true }),
    {
      initialProps: { serverId: 'a' },
      wrapper: ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children),
    },
  );
}

describe('useSetSessionPaused', () => {
  it('sends one request at a time per session', async () => {
    const resolvers: (() => void)[] = [];
    const send = vi.fn(() => new Promise<void>((resolve) => resolvers.push(resolve)));
    const { result, rerender } = render(send);

    act(() => {
      void result.current.setSessionPaused(true);
      void result.current.setSessionPaused(true);
    });
    await waitFor(() => expect(result.current.isPending).toBe(true));
    expect(send).toHaveBeenCalledTimes(1);

    // A request still open for the previous server neither blocks nor marks the next.
    rerender({ serverId: 'b' });
    await waitFor(() => expect(result.current.isPending).toBe(false));
    act(() => void result.current.setSessionPaused(true));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));

    await act(async () => resolvers.forEach((resolve) => resolve()));
    await waitFor(() => expect(result.current.isPending).toBe(false));
  });

  it('rejects a failure without retrying', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const send = vi.fn(() => Promise.reject(new Error('HTTP 500')));
    const { result } = render(send);

    await act(() => expect(result.current.setSessionPaused(false)).rejects.toThrow('HTTP 500'));

    expect(send).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });
});
