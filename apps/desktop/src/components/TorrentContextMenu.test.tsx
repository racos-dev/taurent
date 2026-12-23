import { fireEvent, render, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { createTorrent } from '@taurent/bridge/testing/fixtures/torrent';
import { BridgeAdapter } from '@taurent/bridge/adapters/desktop';
import { toast } from '@taurent/web-ui/components/shared/Toast/toast';
import { openTorrentNumericDialogWindow } from '../windows/dialogs/torrentNumericDialogWindow';
import { TorrentContextMenu } from './TorrentContextMenu';

const torrent = createTorrent(0);

vi.mock('@taurent/bridge/adapters/desktop', () => ({
  BridgeAdapter: { torrents: { getDownloadLimit: vi.fn(), getUploadLimit: vi.fn() } },
}));
vi.mock('../connection', () => ({ useQBClient: () => ({ capabilities: {}, sessionGeneration: 1 }) }));
vi.mock('../hooks/torrents/useTransferCommandList', () => ({
  useTransferCommandList: () => ({ commands: [], selectedTorrents: [torrent], hasSelection: true, isConnected: true }),
}));
vi.mock('../hooks/torrents/useTorrentActions', () => ({ useTorrentActions: () => ({}) }));
vi.mock('../hooks', () => ({
  useCategories: () => ({}), useTags: () => ({}), useSetTorrentCategory: vi.fn(),
  useAddTorrentTags: vi.fn(), useRemoveTorrentTags: vi.fn(),
}));
vi.mock('../windows/dialogs/torrentNumericDialogWindow', () => ({ openTorrentNumericDialogWindow: vi.fn() }));
vi.mock('@taurent/web-ui/components/shared/Toast/toast', () => ({ toast: { error: vi.fn() } }));

beforeEach(() => { vi.clearAllMocks(); });

function selectLimit(label: string) {
  const view = render(
    <TorrentContextMenu x={0} y={0} torrent={torrent} selectedHashes={new Set()} onClose={() => view.unmount()} />,
  );
  fireEvent.click(view.getByText(label));
  expect(view.queryByRole('menu')).toBeNull();
  expect(openTorrentNumericDialogWindow).not.toHaveBeenCalled();
}

it('reports a failed download limit read after the menu closes without opening a dialog', async () => {
  vi.mocked(BridgeAdapter.torrents.getDownloadLimit).mockRejectedValueOnce('Invalid response: limit missing');
  selectLimit('Limit Download Rate…');
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not read the server response. Try again.'));
  expect(openTorrentNumericDialogWindow).not.toHaveBeenCalled();
});

it('waits for the upload limit before opening the dialog after the menu closes', async () => {
  let finish!: () => void;
  vi.mocked(BridgeAdapter.torrents.getUploadLimit).mockReturnValueOnce(new Promise((resolve) => {
    finish = () => resolve({ session_generation: 1, server_id: null, limit: 1234 });
  }));
  selectLimit('Limit Upload Rate…');
  finish();
  await waitFor(() => expect(openTorrentNumericDialogWindow).toHaveBeenCalledExactlyOnceWith({
    type: 'upload', value: 1234, hashes: [torrent.hash],
  }));
});
