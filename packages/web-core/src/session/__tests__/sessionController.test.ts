/**
 * sessionController.test.ts
 *
 * Covers the frontend startup-restore contract for T79:
 * - connect() rejects promptly when bridge.sessionConnectById() rejects,
 *   without waiting for connectTimeoutMs or a session-changed error event.
 * - On rejection: promise rejects, isConnecting returns to false,
 *   error state is set, and no stale pending-connect refs remain.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, act, waitFor } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { buildMockSnapshot, DEFAULT_SERVER } from '@taurent/bridge/testing/mockSession';
import type { SessionStatus } from '@taurent/bridge/types';
import { reportOperationFailure } from '../../hooks/operationFailureReporter';
import type { SessionBridge, SessionEventListener, QueryInvalidator } from '../sessionController';
import { useSessionController } from '../sessionController';

// ─── Mocks ───────────────────────────────────────────────────────────────────

vi.mock('@taurent/shared/utils/perfAudit', () => ({
  mark: vi.fn(),
}));

vi.mock('../../hooks/operationFailureReporter', () => ({
  reportOperationFailure: vi.fn(),
}));

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makeQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function makeWrapper() {
  const queryClient = makeQueryClient();
  return function Wrapper({ children }: { children: ReactNode }) {
    return React.createElement(QueryClientProvider, { client: queryClient }, children);
  };
}

function createFakeBridge(overrides: Partial<SessionBridge> = {}): SessionBridge {
  return {
    getSessionSnapshot: vi.fn().mockResolvedValue({
      status: 'disconnected' as const,
      server_id: null,
      session_generation: 0,
      last_error: null,
    }),
    sessionConnectById: vi.fn().mockResolvedValue(1),
    sessionDisconnect: vi.fn().mockResolvedValue(1),
    sessionHealthCheck: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
}

function createFakeListeners(): SessionEventListener {
  return {
    createSessionEventListener: vi.fn().mockResolvedValue(() => {}),
    createResourceInvalidatedListener: vi.fn().mockResolvedValue(() => {}),
  };
}

function createFakeInvalidator(): QueryInvalidator {
  return {
    invalidateOnConnect: vi.fn(),
    handleResourceInvalidated: vi.fn(),
  };
}

const BASE_RETRY_CONFIG = {
  maxAttempts: 3,
  delayMs: (attempt: number) => 100 * 2 ** (attempt - 1),
  performRetry: vi.fn().mockResolvedValue(1),
};

const STABLE_SERVER = { id: 'server-d21a01f90aa246fb86cbcf810a9575e0' };

// ─── Tests ────────────────────────────────────────────────────────────────────

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('checks a connected session on restore and when the app returns to the foreground', async () => {
  const bridge = createFakeBridge({
    getSessionSnapshot: vi.fn().mockResolvedValue(buildMockSnapshot('connected', DEFAULT_SERVER)),
  });
  const options = {
    bridge,
    listeners: createFakeListeners(),
    invalidator: createFakeInvalidator(),
    queryClient: makeQueryClient(),
    retryConfig: BASE_RETRY_CONFIG,
  };
  const { result } = renderHook(() => useSessionController(options));
  await waitFor(() => expect(result.current.isConnected).toBe(true));
  expect(bridge.sessionHealthCheck).toHaveBeenCalledTimes(1);

  document.dispatchEvent(new Event('visibilitychange'));
  expect(bridge.sessionHealthCheck).toHaveBeenCalledTimes(2);
});

describe('sessionController — command rejection', () => {
  it('rejects the connect promise when sessionConnectById rejects', async () => {
    const bridge = createFakeBridge({
      sessionConnectById: vi.fn().mockRejectedValue(new Error('Connection refused')),
    });
    const listeners = createFakeListeners();
    const invalidator = createFakeInvalidator();

    const { result } = renderHook(
      () =>
        useSessionController({
          bridge,
          listeners,
          queryClient: makeQueryClient(),
          invalidator,
          retryConfig: BASE_RETRY_CONFIG,
          connectTimeoutMs: 30_000,
        }),
      { wrapper: makeWrapper() }
    );

    // Wait for hydration
    await waitFor(() => {
      expect(result.current.isHydrated).toBe(true);
    });

    // The Promise executor runs synchronously; the promise is assigned immediately.
    // Wrap both the synchronous setIsConnecting(true) call inside connect() and the
    // async catch-handler setState calls in act() so React can flush the updates
    // before we assert.
    await act(async () => {
      const connectPromise = result.current.connect(STABLE_SERVER.id);
      // The promise should reject.
      // Note: the catch handler in the controller sets error state; we verify
      // promise rejection here and state in the test below.
      await expect(connectPromise).rejects.toThrow('Connection refused');
    });
  });

  it('sets isConnecting to false and records error after command rejection', async () => {
    const bridge = createFakeBridge({
      sessionConnectById: vi.fn().mockRejectedValue(new Error('Connection refused')),
    });
    const listeners = createFakeListeners();
    const invalidator = createFakeInvalidator();

    const { result } = renderHook(
      () =>
        useSessionController({
          bridge,
          listeners,
          queryClient: makeQueryClient(),
          invalidator,
          retryConfig: BASE_RETRY_CONFIG,
          connectTimeoutMs: 30_000,
        }),
      { wrapper: makeWrapper() }
    );

    await waitFor(() => {
      expect(result.current.isHydrated).toBe(true);
    });

    // Wrap both the synchronous setIsConnecting(true) call inside connect() and the
    // async catch-handler setState calls in act() so React can flush the updates
    // before we assert on subsequent state.
    await act(async () => {
      const connectPromise = result.current.connect(STABLE_SERVER.id);
      // Wait for rejection to settle
      try {
        await connectPromise;
      } catch {
        // expected
      }
    });

    // After rejection, isConnecting should be false and error should be set.
    await waitFor(() => {
      expect(result.current.isConnecting).toBe(false);
    });
    expect(result.current.error).toBe('Connection refused');
    expect(result.current.isConnected).toBe(false);
  });

  it('rejects promptly without waiting for connectTimeoutMs', async () => {
    const bridge = createFakeBridge({
      sessionConnectById: vi.fn().mockRejectedValue(new Error('Connection refused')),
    });
    const listeners = createFakeListeners();
    const invalidator = createFakeInvalidator();

    const { result } = renderHook(
      () =>
        useSessionController({
          bridge,
          listeners,
          queryClient: makeQueryClient(),
          invalidator,
          retryConfig: BASE_RETRY_CONFIG,
          connectTimeoutMs: 30_000,
        }),
      { wrapper: makeWrapper() }
    );

    await waitFor(() => {
      expect(result.current.isHydrated).toBe(true);
    });

    const start = Date.now();
    await act(async () => {
      try {
        await result.current.connect(STABLE_SERVER.id);
      } catch {
        // expected
      }
    });
    const elapsed = Date.now() - start;

    // Should settle well before the 30s timeout
    expect(elapsed).toBeLessThan(5_000);
    expect(result.current.isConnecting).toBe(false);
    expect(result.current.error).toBe('Connection refused');
  });

  it('does not double-reject when command rejects and error event also fires', async () => {
    const bridge = createFakeBridge({
      sessionConnectById: vi.fn().mockRejectedValue(new Error('Connection refused')),
    });
    const listeners = createFakeListeners();
    const invalidator = createFakeInvalidator();

    const { result } = renderHook(
      () =>
        useSessionController({
          bridge,
          listeners,
          queryClient: makeQueryClient(),
          invalidator,
          retryConfig: BASE_RETRY_CONFIG,
          connectTimeoutMs: 30_000,
        }),
      { wrapper: makeWrapper() }
    );

    await waitFor(() => {
      expect(result.current.isHydrated).toBe(true);
    });

    // Wrap both the synchronous setIsConnecting(true) call inside connect() and the
    // async catch-handler setState calls in act() so React can flush the updates
    // before we assert.
    let connectPromise: Promise<void> | null = null;
    await act(async () => {
      connectPromise = result.current.connect(STABLE_SERVER.id);

      // Wait for command rejection to settle
      try {
        await connectPromise;
      } catch {
        // expected
      }
    });

    await waitFor(() => {
      expect(result.current.isConnecting).toBe(false);
    });

    // Now simulate the error event arriving — should not throw.
    // The listener invokes multiple setState calls synchronously (setSessionGeneration,
    // setServerId, reconcile → setIsConnected/setIsConnecting/setError); wrap in act
    // so React flushes the updates before we inspect the result.
    await act(async () => {
      const registered = (listeners.createSessionEventListener as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as ((e: { server_id: string; status: string; session_generation: number; last_error: string | null }) => void) | undefined;
      if (registered) {
        registered({
          server_id: STABLE_SERVER.id,
          status: 'error',
          session_generation: 1,
          last_error: 'Connection refused',
        });
      }
    });

    // Promise already rejected — should not throw again.
    // Safe non-null access: the act block above always assigns connectPromise.
    if (!connectPromise) throw new Error('connectPromise was not assigned');
    await expect(connectPromise).rejects.toThrow('Connection refused');
  });
});

describe('sessionController — disconnect and cancellable retries', () => {
  async function setup(maxAttempts = 3) {
    const listeners = createFakeListeners();
    const options = {
      listeners,
      bridge: createFakeBridge(),
      invalidator: createFakeInvalidator(),
      queryClient: makeQueryClient(),
      retryConfig: { ...BASE_RETRY_CONFIG, maxAttempts },
    };
    const { result, unmount } = renderHook(() => useSessionController(options));
    await waitFor(() => expect(result.current.isHydrated).toBe(true));
    vi.useFakeTimers();

    const [onSession] = vi.mocked(listeners.createSessionEventListener).mock.calls[0];
    const emit = (status: SessionStatus, server_id = 'a') => act(() => {
      onSession({ status, server_id, session_generation: result.current.sessionGeneration + 1, last_error: null });
    });
    emit('error');
    return { result, unmount, emit, bridge: options.bridge, performRetry: options.retryConfig.performRetry };
  }

  async function advance(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  const error = new Error('Disconnect failed');

  it('keeps the connected snapshot and retry target and reports the rejection once', async () => {
    const { result, bridge, emit, performRetry } = await setup();
    emit('connected');
    vi.mocked(bridge.sessionDisconnect).mockRejectedValue(error);
    vi.mocked(bridge.getSessionSnapshot).mockResolvedValue({
      ...buildMockSnapshot('connected', { ...DEFAULT_SERVER, id: 'a' }), session_generation: 3,
    });

    await act(async () => { await expect(result.current.disconnect()).rejects.toBe(error); });

    expect(result.current).toMatchObject({ isConnected: true, serverId: 'a', sessionGeneration: 3 });
    expect(reportOperationFailure).toHaveBeenCalledExactlyOnceWith({ operation: 'session-disconnect:', error });
    await act(result.current.retry);
    await advance(100);
    expect(performRetry).toHaveBeenCalledExactlyOnceWith('a');
  });

  it('finishes cleanup when the snapshot confirms a disconnect despite rejection', async () => {
    const { result, bridge } = await setup();
    vi.mocked(bridge.sessionDisconnect).mockRejectedValue(error);
    vi.mocked(bridge.getSessionSnapshot).mockResolvedValue({
      ...buildMockSnapshot('disconnected', null), session_generation: 2,
    });

    await act(result.current.disconnect);

    expect(result.current).toMatchObject({ isConnected: false, serverId: null, sessionGeneration: 2 });
    await expect(result.current.retry()).rejects.toThrow('No server to retry');
    expect(reportOperationFailure).not.toHaveBeenCalled();
  });

  it('cancels a pending connect but keeps its target if the snapshot also fails', async () => {
    const { result, bridge, performRetry } = await setup();
    vi.mocked(bridge.sessionDisconnect).mockRejectedValue(error);
    vi.mocked(bridge.getSessionSnapshot).mockRejectedValue(new Error('Snapshot failed'));

    await act(async () => {
      const connecting = result.current.connect('a');
      const disconnecting = result.current.disconnect();
      await expect(connecting).rejects.toThrow('Disconnected');
      await expect(disconnecting).rejects.toBe(error);
    });

    expect(result.current).toMatchObject({ isConnecting: false, serverId: 'a', sessionGeneration: 1 });
    expect(reportOperationFailure).toHaveBeenCalledExactlyOnceWith({ operation: 'session-disconnect:', error });
    await act(result.current.retry);
    await advance(100);
    expect(performRetry).toHaveBeenCalledExactlyOnceWith('a');
  });

  it('trusts a disconnected event when the command and snapshot both fail', async () => {
    const { result, bridge, emit } = await setup();
    emit('connected');
    vi.mocked(bridge.sessionDisconnect).mockImplementation(async () => {
      emit('disconnected');
      throw error;
    });
    vi.mocked(bridge.getSessionSnapshot).mockRejectedValue(new Error('Snapshot failed'));

    await act(result.current.disconnect);

    expect(result.current).toMatchObject({ isConnected: false, serverId: null });
    expect(reportOperationFailure).not.toHaveBeenCalled();
  });

  it('ignores a stale disconnected snapshot after a newer server event', async () => {
    const { result, bridge, emit, performRetry } = await setup();
    vi.mocked(bridge.sessionDisconnect).mockRejectedValue(error);
    vi.mocked(bridge.getSessionSnapshot).mockImplementation(async () => {
      emit('connected', 'b');
      return buildMockSnapshot('disconnected', null);
    });

    await act(async () => { await expect(result.current.disconnect()).rejects.toBe(error); });

    expect(result.current).toMatchObject({ isConnected: true, serverId: 'b', sessionGeneration: 2 });
    await act(result.current.retry);
    await advance(100);
    expect(performRetry).toHaveBeenCalledExactlyOnceWith('b');
  });

  it('leaves a replacement connect alone before its first event', async () => {
    const { result, bridge, emit } = await setup();
    vi.mocked(bridge.sessionDisconnect).mockRejectedValue(error);
    vi.mocked(bridge.getSessionSnapshot).mockResolvedValue(buildMockSnapshot('disconnected', null));
    let connecting!: Promise<void>;
    await act(async () => {
      const disconnecting = result.current.disconnect();
      connecting = result.current.connect('b');
      await expect(disconnecting).rejects.toBe(error);
    });
    expect(result.current.isConnecting).toBe(true);
    emit('connected', 'b');
    await connecting;
  });

  it('cancels exponential backoff on disconnect and starts a fresh retry only once', async () => {
    const { result, emit, performRetry } = await setup();
    await act(result.current.retry);
    await advance(100);
    await act(result.current.retry);
    await advance(150);
    expect(performRetry).toHaveBeenCalledTimes(1);

    await act(result.current.disconnect);
    await advance(50);
    expect(performRetry).toHaveBeenCalledTimes(1);
    expect(result.current.retryState).toMatchObject({ isRetrying: false, attemptCount: 0 });
    emit('error', 'b');
    await act(result.current.retry);
    await act(result.current.retry);
    await advance(99);
    expect(performRetry).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(performRetry).toHaveBeenCalledTimes(2);
    expect(performRetry).toHaveBeenLastCalledWith('b');
  });

  it('drops the old target when another window changes servers during backoff', async () => {
    const { result, emit, performRetry } = await setup();
    await act(result.current.retry);
    emit('connecting', 'b');
    await advance(100);
    expect(performRetry).not.toHaveBeenCalled();
    emit('error', 'b');
    await act(result.current.retry);
    await advance(100);
    expect(performRetry).toHaveBeenCalledExactlyOnceWith('b');
  });

  it('cancels immediately on replacement connect, before its first event', async () => {
    const { result, emit, performRetry } = await setup();
    await act(result.current.retry);
    await act(async () => {
      const connecting = result.current.connect('b');
      await vi.advanceTimersByTimeAsync(100);
      emit('connected', 'b');
      await connecting;
    });
    expect(performRetry).not.toHaveBeenCalled();
  });

  it('cancels pending work on unmount', async () => {
    const { result, unmount, performRetry } = await setup();
    await act(result.current.retry);
    unmount();
    await advance(100);
    expect(performRetry).not.toHaveBeenCalled();
  });

  it.each(['resolve', 'reject'])('ignores a superseded reconnect that finishes late (%s)', async (outcome) => {
    const { result, emit, performRetry } = await setup();
    let finish!: () => void;
    performRetry.mockReturnValueOnce(new Promise<number>((resolve, reject) => {
      finish = () => outcome === 'resolve' ? resolve(1) : reject(new Error('stale'));
    }));
    await act(result.current.retry);
    await advance(100);
    emit('connecting');
    emit('error');
    expect(result.current.retryState.isRetrying).toBe(true);

    emit('connected');
    emit('error');
    await act(result.current.retry);
    await act(async () => finish());
    expect(result.current.retryState.isRetrying).toBe(true);
    await act(result.current.retry);
    await advance(500);
    expect(performRetry).toHaveBeenCalledTimes(2);
  });

  it('shares the retry guard and delay with a single 30s recovery probe per exhausted run', async () => {
    const { result, emit, performRetry } = await setup(1);
    await act(result.current.retry);
    await advance(100);
    await act(result.current.retry);
    expect(result.current.retryState.maxAttemptsReached).toBe(true);

    const error = new Error('offline');
    performRetry.mockClear().mockRejectedValueOnce(error);
    await advance(30_000);
    await act(result.current.retry);
    await advance(99);
    expect(performRetry).not.toHaveBeenCalled();
    await advance(1);
    expect(performRetry).toHaveBeenCalledTimes(1);
    await advance(60_000);
    expect(performRetry).toHaveBeenCalledTimes(1);
    expect(reportOperationFailure).toHaveBeenCalledExactlyOnceWith({ operation: 'session-retry:background', error });

    await act(result.current.retry);
    expect(result.current.retryState.isRetrying).toBe(true);
    emit('connected');
    await advance(60_000);
    expect(performRetry).toHaveBeenCalledTimes(1);
    expect(result.current.retryState).toMatchObject({ isRetrying: false, maxAttemptsReached: false });
  });
});
