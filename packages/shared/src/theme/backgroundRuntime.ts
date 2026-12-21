/**
 * Browser-only theme background runtime resolvers.
 * Uses matchMedia — must NOT be imported in Node/Vite config context.
 *
 * Used by apps/desktop/src/windows/auxWindowManager.ts to set the OS-level webview
 * backgroundColor at window creation time, matching the OS color scheme.
 */
import type { ThemeVariant } from './types';
import { getThemeBackground, hexToRgba, DEFAULT_THEME_BACKGROUND } from './background';

function getSystemThemeVariant(): ThemeVariant {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** Resolve an OS-scheme background for native window creation/chrome. */
export function resolveSystemThemeBackgroundRgba(): [number, number, number, number] {
  return hexToRgba(getSystemThemeVariant() === 'dark' ? DEFAULT_THEME_BACKGROUND : getThemeBackground('theme-catppuccin-latte'));
}
