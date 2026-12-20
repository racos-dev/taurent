// Runtime-agnostic transport contract
// This interface defines the minimum contract any transport must implement
// to be used with the bridge adapters in desktop.ts and mobile-tauri.ts.

/**
 * Unlisten function - returned by listen() to allow removing the listener.
 * This is the same signature as @tauri-apps/api/event's UnlistenFn.
 */
export type UnlistenFn = () => void | Promise<void>;

/**
 * The minimum transport interface that any platform bridge must implement.
 * Contains only invoke (request/response) and listen (event subscription).
 */
export interface Transport {
  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
  listen<T>(event: string, handler: (payload: T) => void): Promise<UnlistenFn>;
}
