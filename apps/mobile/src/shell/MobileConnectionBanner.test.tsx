import { act, fireEvent, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { MobileConnectionBanner } from './MobileConnectionBanner';

const disconnect = vi.fn();
const navigate = vi.fn();

vi.mock('../connection', () => ({ useQBClient: () => ({ disconnect }) }));
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }));
vi.mock('@taurent/web-core/sync', () => ({
  useConnectionHealth: () => ({ state: 'connected_unavailable' }),
}));

it('stays on the current screen until Switch Server successfully disconnects', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  disconnect.mockRejectedValueOnce(new Error('Disconnect failed')).mockResolvedValueOnce(undefined);
  const { getByRole } = render(<MobileConnectionBanner />);
  const button = getByRole('button', { name: 'Switch Server' });

  await act(async () => { fireEvent.click(button); });
  expect(navigate).not.toHaveBeenCalled();

  await act(async () => { fireEvent.click(button); });
  expect(navigate).toHaveBeenCalledExactlyOnceWith('/servers');
});
