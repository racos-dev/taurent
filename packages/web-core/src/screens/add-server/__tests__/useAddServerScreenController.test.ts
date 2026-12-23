import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useAddServerScreenController } from '../useAddServerScreenController';

describe('useAddServerScreenController', () => {
  it('returns semantic validation codes instead of captured display copy', () => {
    const { result } = renderHook(() =>
      useAddServerScreenController({
        addServer: vi.fn(),
        onSuccess: vi.fn(),
        bridgeServers: { normalizeServerUrl: vi.fn() },
      }),
    );

    act(() => {
      result.current.setName('');
      result.current.setUrl('https://');
      result.current.setUsername('');
    });

    expect(result.current.validationErrors).toEqual({
      name: 'nameRequired',
      url: 'invalidUrl',
      username: 'usernameRequired',
    });
  });

  it.each(['stale_session_generation', new Error('stale_session_generation')])(
    'keeps the saved server and shows the error when a switch is superseded (%s)',
    async (error) => {
      const removeServer = vi.fn();
      const formatError = vi.fn().mockReturnValue('Switch superseded');
      const { result } = renderHook(() => useAddServerScreenController({
        addServer: vi.fn().mockResolvedValue({ id: 'server-1' }),
        onSuccess: vi.fn().mockRejectedValue(error),
        bridgeServers: { normalizeServerUrl: vi.fn().mockResolvedValue({ normalized: 'http://localhost' }) },
        removeServer,
        formatError,
      }));
      act(() => {
        result.current.setName('Local');
        result.current.setUrl('http://localhost');
        result.current.setUsername('admin');
      });
      await act(() => result.current.handleSubmit());

      expect(removeServer).not.toHaveBeenCalled();
      expect(formatError).toHaveBeenCalledWith(error);
      expect(result.current.error).toBe('Switch superseded');
    },
  );

  it('keeps entered values and shows an error when connection after add fails', async () => {
    const addServer = vi.fn().mockResolvedValue({ id: 'server-1' });
    const onSuccess = vi.fn().mockRejectedValue(new Error('auth error: invalid credentials'));
    const bridgeServers = {
      normalizeServerUrl: vi.fn().mockResolvedValue({ normalized: 'localhost:8080/api/v2' }),
    };
    const removeServer = vi.fn().mockRejectedValue(new Error('cleanup failed'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { result } = renderHook(() =>
      useAddServerScreenController({ addServer, removeServer, onSuccess, bridgeServers }),
    );

    const url = 'localhost:8080/api/v2/api/v2/';
    act(() => {
      result.current.setName('Local qBittorrent');
      result.current.setUrl(` ${url} `);
      result.current.setUsername('admin');
      result.current.setPassword('adminadmin');
    });

    await act(async () => {
      await result.current.handleSubmit();
    });

    expect(bridgeServers.normalizeServerUrl).toHaveBeenCalledWith({ url, defaultScheme: '' });
    expect(addServer.mock.calls[0][1]).toBe(url);
    expect(removeServer).toHaveBeenCalledWith('server-1');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    expect(result.current.name).toBe('Local qBittorrent');
    expect(result.current.url).toBe('localhost:8080/api/v2');
    expect(result.current.username).toBe('admin');
    expect(result.current.password).toBe('adminadmin');
    expect(result.current.error).toBe('invalid credentials');
    expect(result.current.isSubmitting).toBe(false);
  });
});
