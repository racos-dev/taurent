import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { preferencesKey } from '../../query/keys';
import { useSetPreferences } from '../usePreferencesMutations';

it('keeps rollback and automatic retries scoped to the original session', async () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: 1, retryDelay: 0 } } });
  const first = { serverId: 'A', sessionGeneration: 1, isConnected: true };
  const second = { serverId: 'B', sessionGeneration: 2, isConnected: true };
  client.setQueryData(preferencesKey(first), { listen_port: 1000 });
  client.setQueryData(preferencesKey(second), { listen_port: 2000 });

  let fail!: (error: Error) => void;
  const pending = new Promise<void>((_, reject) => { fail = reject; });
  const mutationFn = vi.fn().mockReturnValueOnce(pending);
  const { result, rerender } = renderHook((scope) => useSetPreferences({ scope, mutationFn }), {
    initialProps: first,
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });

  const request = result.current.mutateAsync({ listen_port: 3000 });
  await waitFor(() => expect(mutationFn).toHaveBeenCalledOnce());
  rerender(second);
  fail(new Error('Save failed'));
  await expect(request).rejects.toThrow('Settings session changed');
  expect(mutationFn).toHaveBeenCalledOnce();
  expect(client.getQueryData(preferencesKey(first))).toEqual({ listen_port: 1000 });
  expect(client.getQueryData(preferencesKey(second))).toEqual({ listen_port: 2000 });
});
