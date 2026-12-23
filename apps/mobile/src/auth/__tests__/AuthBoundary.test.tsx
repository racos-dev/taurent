import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';

const app = vi.hoisted(() => ({ client: {}, servers: {} }));

vi.mock('../../connection/QBClientProvider', () => ({ useQBClient: () => app.client }));
vi.mock('../../connection/ServerManager', () => ({ useServerManager: () => app.servers }));

import { AuthBoundary } from '../AuthBoundary';


const server = { id: 'a' };

function setup({
  path = '/',
  state = undefined as unknown,
  client = {},
  servers = {},
} = {}) {
  app.client = {
    connect: vi.fn(),
    isConnected: false,
    isConnecting: false,
    isHydrated: true,
    serverId: null,
    ...client,
  };
  app.servers = { servers: [server], currentServer: server, loading: false, ...servers };
  const router = createMemoryRouter(
    [{ element: <AuthBoundary />, children: [{ path: '*', element: <p>page</p> }] }],
    { initialEntries: [{ pathname: path, state }] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

const connected = { isConnected: true, serverId: 'a' };

describe('AuthBoundary', () => {
  it.each([
    ['Initializing...', { client: { isHydrated: false } }],
    ['Loading servers...', { servers: { loading: true } }],
    ['Connecting...', { client: { connect: () => new Promise(() => {}) } }],
  ])('renders the %s screen', (text, options) => {
    setup(options);
    expect(screen.getByText(text)).toBeDefined();
    expect(screen.queryByText('page')).toBeNull();
  });

  it.each(['/servers', '/add-server'])('keeps the public path %s mounted while disconnected', (path) => {
    const router = setup({ path, servers: { currentServer: null } });
    expect(screen.getByText('page')).toBeDefined();
    expect(router.state.location.pathname).toBe(path);
  });

  it.each([
    ['without saved servers', '/', '/add-server', { servers: { servers: [], currentServer: null } }],
    ['without a current server', '/', '/servers', { servers: { currentServer: null } }],
    ['connected on the server list', '/servers', '/', { client: connected }],
    ['connected on add server', '/add-server', '/', { client: connected }],
  ])('replaces history when redirecting %s', async (_name, path, target, options) => {
    const router = setup({ path, ...options });
    await waitFor(() => expect(router.state.location.pathname).toBe(target));
    expect(router.state.historyAction).toBe('REPLACE');
  });

  it('passes the auto-connect failure to the server list', async () => {
    const router = setup({ client: { connect: () => Promise.reject(new Error('refused')) } });
    await waitFor(() => expect(router.state.location.pathname).toBe('/servers'));
    expect(router.state.location.state).toEqual({ error: 'refused', serverId: 'a' });
    expect(router.state.historyAction).toBe('REPLACE');
  });

  it('stays on the server list when the connected redirect is suppressed', () => {
    const router = setup({ path: '/servers', state: { suppressConnectedRedirect: true }, client: connected });
    expect(screen.getByText('page')).toBeDefined();
    expect(router.state.location.pathname).toBe('/servers');
  });
});
