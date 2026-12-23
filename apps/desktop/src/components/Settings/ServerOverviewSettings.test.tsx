import { act, fireEvent, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { openServerDeleteDialogWindow } from '../../windows/dialogs/serverDeleteDialogWindow';
import { ServerOverviewSettings } from './ServerOverviewSettings';

const updateServer = vi.fn();
const connect = vi.fn();

vi.mock('../../connection', () => ({
  useServerManager: () => ({
    servers: [{ id: 'a', name: 'Server A', url: 'http://a:8080', username: 'admin' }],
    currentServer: null,
    loading: false,
    error: null,
    updateServer,
  }),
  useQBClient: () => ({ serverId: null, connect }),
}));
vi.mock('@taurent/bridge/adapters/desktop', () => ({ BridgeAdapter: { servers: {} } }));
vi.mock('../../windows/dialogs/serverDeleteDialogWindow', () => ({ openServerDeleteDialogWindow: vi.fn() }));

it('sends edited credentials once saved and never carries them into a new edit', async () => {
  updateServer.mockRejectedValueOnce(new Error('rejected')).mockResolvedValue(undefined);
  const view = render(<ServerOverviewSettings />);
  const password = () => view.getByPlaceholderText(/password/i) as HTMLInputElement;
  const openEdit = () => fireEvent.click(view.getByTitle('Edit server'));
  const save = () => act(async () => { fireEvent.click(view.getByRole('button', { name: 'Save Changes' })); });

  openEdit();
  fireEvent.change(password(), { target: { value: 'discarded' } });
  fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
  openEdit();
  expect(password().value).toBe('');

  fireEvent.change(password(), { target: { value: 'secret' } });
  await save();
  expect(view.getByText('Could not save settings. Try again.')).toBeDefined();
  expect(password().value).toBe('secret');

  await save();
  expect(updateServer).toHaveBeenLastCalledWith('a', expect.objectContaining({ password: 'secret' }));
  expect(connect).not.toHaveBeenCalled();
  openEdit();
  expect(password().value).toBe('');

  fireEvent.click(view.getByRole('button', { name: /Use API key/i }));
  fireEvent.change(view.getByPlaceholderText(/API key/i), { target: { value: 'key' } });
  await save();
  expect(updateServer).toHaveBeenLastCalledWith('a', expect.objectContaining({ apiKey: 'key' }));
});

it('asks for confirmation in the delete dialog before removing', async () => {
  const view = render(<ServerOverviewSettings />);
  await act(async () => { fireEvent.click(view.getByTitle('Delete server')); });
  expect(openServerDeleteDialogWindow).toHaveBeenCalledExactlyOnceWith({ serverId: 'a', serverName: 'Server A' });
});
