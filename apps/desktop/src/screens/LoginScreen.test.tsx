import { render } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { LoginScreen } from './LoginScreen';

vi.mock('../connection', () => ({
  useServerManager: () => ({ servers: [], loading: false, removeServer: vi.fn() }),
  useQBClient: () => ({ serverId: 'removed', isConnected: true, isHydrated: true, isConnecting: false }),
}));
vi.mock('../windows/dialogs/serverDeleteDialogWindow', () => ({ openServerDeleteDialogWindow: vi.fn() }));
vi.mock('../windows/settings/settingsWindow', () => ({ openSettingsWindow: vi.fn() }));

// AuthBoundary owns the connected redirect; a second one here loops once the current server is removed.
it('stays on /login while connected to a removed server', () => {
  let pathname = '';
  function Location() {
    pathname = useLocation().pathname;
    return null;
  }

  render(
    <MemoryRouter initialEntries={['/login']}>
      <Location />
      <Routes>
        <Route path="/login" element={<LoginScreen />} />
        <Route path="/" element={null} />
      </Routes>
    </MemoryRouter>,
  );

  expect(pathname).toBe('/login');
});
