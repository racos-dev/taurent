// Session platform adapter — desktop-specific wiring for createSessionProvider.
// All heavy session logic lives in web-core's sessionController.

import { BridgeAdapter } from '@taurent/bridge/adapters/desktop'
import { createSessionEventListener, createResourceInvalidatedListener } from '@taurent/bridge/transport/tauri';
import { MAX_RETRY_ATTEMPTS, RETRY_DELAY_MS } from '@taurent/bridge/types';
import { createSessionAdapter } from '@taurent/web-core/session';

const { useSessionOptions } = createSessionAdapter({
  bridgeAdapter: BridgeAdapter,
  listenerFactories: { createSessionEventListener, createResourceInvalidatedListener },
  retryConfig: {
    maxAttempts: MAX_RETRY_ATTEMPTS,
    delayMs: (attempt) => RETRY_DELAY_MS * 2 ** (attempt - 1),
    performRetry: () => BridgeAdapter.sessionReconnect(),
  },
});

export { useSessionOptions as useDesktopSessionOptions };
