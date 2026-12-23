import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PathMapping } from '@taurent/bridge';
import { SettingsScreen } from '../../screens/SettingsScreen';
import { getCurrentWindow } from '../../testing/mockTauriWindow';

const { client, getMappings, setMappings } = vi.hoisted(() => ({
  client: { serverId: 'a' },
  getMappings: vi.fn(),
  setMappings: vi.fn(),
}));
vi.mock('../../connection', () => ({ useQBClient: () => client }));
vi.mock('@taurent/bridge/adapters/desktop', () => ({
  BridgeAdapter: { getPathMappings: getMappings, setPathMappings: setMappings },
}));
vi.mock('@tauri-apps/api/window', () => import('../../testing/mockTauriWindow'));
vi.mock('../../windows/settings/settingsWindow', () => ({
  setScrollToSectionRef: vi.fn(), setupScrollToSectionListener: () => vi.fn(),
}));
vi.mock('@taurent/web-ui', async (importOriginal) => ({
  ...await importOriginal<typeof import('@taurent/web-ui')>(), LanguageSettingsPanel: () => null,
}));
vi.mock('../../platform', () => ({ storage: {} }));
vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...await importOriginal<typeof import('@tanstack/react-query')>(), useQueryClient: vi.fn(),
}));
vi.mock('@taurent/web-core/hooks', () => ({
  useDeleteAddedTorrentFilesPreference: () => ({ error: null }),
}));
vi.mock('../../hooks/settings/useSettings', () => ({
  usePreferences: () => ({}), useSetPreferences: () => ({}), useToggleSpeedLimitsMode: () => ({}),
}));
vi.mock('../../hooks/settings/useDesktopWindowSettings', () => ({
  useDesktopWindowSettings: () => ({ localSettings: {} }),
}));
vi.mock('./ServerOverviewSettings', () => ({ ServerOverviewSettings: () => null }));
vi.mock('./DesktopThemeSettings', () => ({ DesktopThemeSettings: () => null }));
vi.mock('./DesktopAboutSettings', () => ({ DesktopAboutSettings: () => null }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const row = { serverPath: '/data', localPath: '/local' };
const edit = (value: string) => fireEvent.change(screen.getByPlaceholderText('/mnt/torrents'), { target: { value } });
const advanceDebounce = () => act(async () => { await vi.advanceTimersByTimeAsync(600); });
const add = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Add path mapping' });

async function openSettings() {
  const view = render(<SettingsScreen />, { wrapper: MemoryRouter });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  return async (serverId: string) => {
    client.serverId = serverId;
    await act(async () => view.rerender(<SettingsScreen />));
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  void getCurrentWindow().show();
  client.serverId = 'a';
  getMappings.mockReset().mockResolvedValue([row]);
  setMappings.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('blocks edits during loading and after a failed switch, ignoring late loads', async () => {
  const switchTo = await openSettings();
  const slow = deferred<PathMapping[]>();
  getMappings.mockReturnValueOnce(slow.promise).mockRejectedValueOnce(new Error('load failed'));
  await switchTo('b');
  expect(add().disabled).toBe(true);
  expect(screen.queryByDisplayValue('/local')).toBeNull();
  await switchTo('c');
  await act(async () => slow.resolve([row]));
  expect(screen.getByText(/Could not update path mappings/)).toBeDefined();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(add().disabled).toBe(true);
  expect(setMappings).not.toHaveBeenCalled();
});

it('flushes the last debounced edit to its original server on switch and unmount', async () => {
  const switchTo = await openSettings();
  edit('/first');
  edit('/last');
  await switchTo('b');
  expect(setMappings).toHaveBeenCalledExactlyOnceWith('a', [{ ...row, localPath: '/last' }]);
  edit('/other');
  cleanup();
  await advanceDebounce();
  expect(setMappings).toHaveBeenCalledTimes(2);
  expect(setMappings).toHaveBeenLastCalledWith('b', [{ ...row, localPath: '/other' }]);
});

it('lets another server load but waits for the ongoing save before reloading its server', async () => {
  const save = deferred<void>();
  setMappings.mockReturnValueOnce(save.promise);
  const switchTo = await openSettings();
  edit('/updated');
  await advanceDebounce();
  await switchTo('b');
  expect(screen.queryByText('Saving…')).toBeNull();
  expect(add().disabled).toBe(false);
  await switchTo('a');
  expect(getMappings).toHaveBeenCalledTimes(2);
  expect(add().disabled).toBe(true);
  getMappings.mockResolvedValueOnce([{ ...row, localPath: '/updated' }]);
  await act(async () => save.resolve());
  expect(screen.getByDisplayValue('/updated')).toBeDefined();
  expect(screen.queryByText('Saved')).toBeNull();
});

it('serializes overlapping saves and only marks the latest edit saved', async () => {
  const first = deferred<void>();
  const second = deferred<void>();
  setMappings.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  await openSettings();
  edit('/first');
  await advanceDebounce();
  edit('/second');
  await advanceDebounce();
  expect(setMappings).toHaveBeenCalledTimes(1);
  await act(async () => first.resolve());
  expect(setMappings).toHaveBeenLastCalledWith('a', [{ ...row, localPath: '/second' }]);
  expect(screen.getByText('Saving…')).toBeDefined();
  expect(screen.queryByText('Saved')).toBeNull();
  await act(async () => second.resolve());
  expect(screen.getByText('Saved')).toBeDefined();
});

it('waits for edits made while a native close is in progress', async () => {
  const first = deferred<void>();
  setMappings.mockReturnValueOnce(first.promise);
  await openSettings();
  edit('/first');
  const closing = getCurrentWindow().requestClose();
  edit('/last');
  await act(async () => {
    first.resolve();
    expect(await closing).toBe(true);
  });
  expect(setMappings).toHaveBeenCalledTimes(2);
  expect(setMappings).toHaveBeenLastCalledWith('a', [{ ...row, localPath: '/last' }]);
});

it.each(['Save & Close', 'Discard & Close'])('holds a failed close until the user chooses %s', async (action) => {
  const save = deferred<void>();
  setMappings.mockReturnValueOnce(save.promise.then(() => { throw new Error('save failed'); }));
  await openSettings();
  edit('/last');
  const win = getCurrentWindow();
  // Native close() dispatches another close request, unlike the renderer mock.
  const close = win.close.bind(win);
  vi.spyOn(win, 'close').mockImplementation(async () => {
    if (await win.requestClose()) await close();
  });
  const closing = win.requestClose();
  expect(setMappings).toHaveBeenCalledExactlyOnceWith('a', [{ ...row, localPath: '/last' }]);
  await act(async () => {
    save.resolve();
    expect(await closing).toBe(false);
  });
  expect(screen.getByRole('alert').textContent).toMatch(/Could not update path mappings/);
  expect(await win.isVisible()).toBe(true);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: action })); });
  expect(setMappings).toHaveBeenCalledTimes(action === 'Save & Close' ? 2 : 1);
  expect(await win.isVisible()).toBe(false);
});
