import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import type { HydratedQueryScope } from '@taurent/web-core/query';
import { useTorrentSelectionStore } from '@/stores';
import { AppShell } from './AppShell';

const session: HydratedQueryScope = {
  serverId: 'a', sessionGeneration: 1, isConnected: true, isHydrated: true,
};

vi.mock('../../connection', () => ({
  useQBClient: () => session,
  useMaindataSelector: () => undefined,
}));
vi.mock('../../hooks/shell/useShellPersistence', () => ({ useShellPersistence: vi.fn() }));
vi.mock('../../hooks/shell/useNativeMenuSync', () => ({ useNativeMenuSync: vi.fn() }));
vi.mock('../../hooks/platform/useDragAndDrop', () => ({ useWindowDragAndDrop: () => ({ isDragging: false }) }));
vi.mock('../../hooks', () => ({ TorrentWorkspaceViewProvider: () => null }));
vi.mock('../../components/DragDropOverlay', () => ({ DragDropOverlay: () => null }));
vi.mock('./ConnectedServerUnavailableOverlay', () => ({ ConnectedServerUnavailableOverlay: () => null }));
vi.mock('../MenuBar', () => ({ MenuBar: () => null }));
vi.mock('../../components/Toolbar/MainToolbar', () => ({ MainToolbar: () => null }));
vi.mock('../Sidebar', () => ({ Sidebar: () => null }));
vi.mock('../StatusBar', () => ({ StatusBar: () => null }));
vi.mock('../../components/DetailPanel', () => ({ DetailPanel: () => null }));

it('clears only the previous hydrated scope once on server switch and disconnect', () => {
  const client = new QueryClient();
  const remove = vi.spyOn(client, 'removeQueries');
  const shell = () => (
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <AppShell>{null}</AppShell>
      </QueryClientProvider>
    </MemoryRouter>
  );
  const { rerender } = render(shell());
  const removals = (serverId: string, generation: number) =>
    ['categories', 'tags'].map(resource => [
      { queryKey: [resource, serverId, generation] },
    ]);

  session.sessionGeneration = 2;
  rerender(shell());
  expect(remove).not.toHaveBeenCalled();

  const selection = useTorrentSelectionStore.getState();
  selection.selectTorrent('abc', false, false);
  selection.setPanelTorrentHash('abc');
  Object.assign(session, { serverId: 'b', sessionGeneration: 3, isHydrated: false });
  rerender(shell());
  expect(remove).not.toHaveBeenCalled();

  session.isHydrated = true;
  rerender(shell());
  expect(remove.mock.calls).toEqual(removals('a', 2));
  expect(useTorrentSelectionStore.getState().selectedHashes.size).toBe(0);
  expect(useTorrentSelectionStore.getState().panelTorrentHash).toBeNull();

  remove.mockClear();
  Object.assign(session, { isConnected: false, serverId: null, sessionGeneration: 4 });
  rerender(shell());
  expect(remove.mock.calls).toEqual(removals('b', 3));
});
