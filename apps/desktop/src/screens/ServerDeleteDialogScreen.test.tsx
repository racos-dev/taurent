import { act, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { emit } from '@tauri-apps/api/event';
import { dismissDialogWindow } from '../windows/dialogs/dialogHostWindow';
import { ServerDeleteDialogScreen } from './ServerDeleteDialogScreen';

const removeServer = vi.fn();
const disconnect = vi.fn();

vi.mock('../connection', () => ({
  useServerManager: () => ({ servers: [{ id: 'a' }, { id: 'b' }], removeServer }),
  useQBClient: () => ({ serverId: 'a', disconnect }),
}));
vi.mock('@tauri-apps/api/event', () => ({ emit: vi.fn() }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ setTitle: vi.fn() }) }));
vi.mock('../windows/dialogs/dialogHostWindow', () => ({ dismissDialogWindow: vi.fn() }));

it('announces removal even when disconnect fails and retries only the disconnect', async () => {
  disconnect.mockRejectedValueOnce(new Error('Network error')).mockResolvedValueOnce(undefined);
  const { getByRole, getByText } = render(
    <MemoryRouter initialEntries={['/?serverId=a']}>
      <ServerDeleteDialogScreen />
    </MemoryRouter>,
  );

  await act(async () => { fireEvent.click(getByRole('button', { name: 'Delete' })); });
  expect(getByText(/Cannot reach the server/)).toBeDefined();
  expect(emit).toHaveBeenCalledExactlyOnceWith('server-list-changed', {});
  expect(dismissDialogWindow).not.toHaveBeenCalled();

  await act(async () => { fireEvent.click(getByRole('button', { name: 'Delete' })); });
  expect(removeServer).toHaveBeenCalledExactlyOnceWith('a');
  expect(emit).toHaveBeenCalledTimes(2);
  expect(disconnect).toHaveBeenCalledTimes(2);
  expect(dismissDialogWindow).toHaveBeenCalledTimes(1);
});
