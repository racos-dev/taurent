// Tauri-specific transport - the only place @tauri-apps/api invoke/listen should exist
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn as TauriUnlistenFn } from '@tauri-apps/api/event';
import type { Transport } from './transport';
import type {
  SessionChangedEvent,
  ResourceInvalidatedEvent,
  ThemeChangedEvent,
  LanguageChangedEvent,
} from '../events';

// Re-export UnlistenFn for consumers that need the Tauri-specific version
export type { UnlistenFn as TauriUnlistenFn } from '@tauri-apps/api/event';

// Wrap invoke to normalize error handling
export function invokeWrap<T>(promise: Promise<T>): Promise<T> {
  return promise.catch((e) => {
    if (e instanceof Error) {
      throw e;
    }
    throw new Error(String(e));
  });
}

// Generic invoke wrapper for typed Tauri commands
export async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return invokeWrap(invoke<T>(cmd, args));
}

/**
 * Tauri transport implementation.
 * Implements the Transport interface from ./transport.ts
 */
export function createTauriTransport(): Transport {
  return {
    invoke: <T>(cmd: string, args?: Record<string, unknown>) => tauriInvoke<T>(cmd, args),
    listen: <T>(event: string, handler: (payload: T) => void) => {
      return listen<T>(event, (e) => handler(e.payload));
    },
  };
}

// Event listener creators - Tauri-specific, not part of the Transport interface
export function createSessionEventListener(
  callback: (event: SessionChangedEvent) => void
): Promise<TauriUnlistenFn> {
  return listen<SessionChangedEvent>('session-changed', (event) => {
    callback(event.payload);
  });
}

export function createResourceInvalidatedListener(
  callback: (event: ResourceInvalidatedEvent) => void
): Promise<TauriUnlistenFn> {
  return listen<ResourceInvalidatedEvent>('resource-invalidated', (event) => {
    callback(event.payload);
  });
}

export function createThemeChangedListener(
  callback: (event: ThemeChangedEvent) => void
): Promise<TauriUnlistenFn> {
  return listen<ThemeChangedEvent>('theme-changed', (event) => {
    callback(event.payload);
  });
}

export function createLanguageChangedListener(
  callback: (event: LanguageChangedEvent) => void
): Promise<TauriUnlistenFn> {
  return listen<LanguageChangedEvent>('language-changed', (event) => {
    callback(event.payload);
  });
}

export interface NativeNotificationPayload {
  title: string;
  body: string;
}
