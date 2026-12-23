import React, { act } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TransferLimitDialogScreen } from './TransferLimitDialogScreen';

const mocks = vi.hoisted(() => ({
  searchParams: new URLSearchParams(),
  setTitle: vi.fn(async () => {}),
  dismissDialogWindow: vi.fn(async () => {}),
  getDownloadLimit: vi.fn(async () => ({ limit: 50 * 1024 })),
  getUploadLimit: vi.fn(async () => ({ limit: 100 * 1024 })),
  setDownloadLimit: vi.fn(async () => ({ ok: true })),
  setUploadLimit: vi.fn(async () => ({ ok: true })),
  setPreferences: vi.fn(async () => ({ ok: true })),
  supportsSpeedLimitsApi: false,
  sessionGeneration: 42,
  getSpeedLimits: vi.fn(),
  setSpeedLimits: vi.fn(async () => ({ success: true })),
}));

vi.mock('react-router-dom', () => ({
  useSearchParams: () => [mocks.searchParams],
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ setTitle: mocks.setTitle }),
}));

vi.mock('@taurent/bridge/adapters/desktop', () => ({
  BridgeAdapter: {
    transfer: {
      getDownloadLimit: mocks.getDownloadLimit,
      getUploadLimit: mocks.getUploadLimit,
      setDownloadLimit: mocks.setDownloadLimit,
      setUploadLimit: mocks.setUploadLimit,
      getSpeedLimits: mocks.getSpeedLimits,
      setSpeedLimits: mocks.setSpeedLimits,
    },
    application: {
      setPreferences: mocks.setPreferences,
    },
  },
}));

vi.mock('@taurent/web-ui', async () => ({
  // The real fields and number input, so unit conversion and rounding are exercised.
  SpeedLimitFields: (await import('../../../../packages/web-ui/src/components/dialogs/SpeedLimitFields')).SpeedLimitFields,
  DialogActions: ({
    actions,
  }: {
    actions: Array<{ label: string; onClick: () => void; disabled?: boolean }>;
  }) => (
    <div>
      {actions.map((action) => (
        <button key={action.label} type="button" onClick={action.onClick} disabled={action.disabled}>
          {action.label}
        </button>
      ))}
    </div>
  ),
  NumberInput: React.forwardRef<
    HTMLInputElement,
    React.InputHTMLAttributes<HTMLInputElement> & {
      unitMode?: 'bytes' | 'bytes-per-second';
      unitDefault?: string;
      onValueChange?: (value: number) => void;
    }
  >(({ unitMode, unitDefault, onValueChange, onChange, value, ...props }, ref) => {
    const factor = unitMode && unitDefault !== 'b' ? 1024 : 1;
    const displayValue = unitMode ? String(Number(value ?? 0) / factor) : value;

    return (
      <input
        ref={ref}
        type="number"
        value={displayValue}
        onChange={(event) => {
          onValueChange?.(unitMode ? Number(event.target.value) * factor : Number(event.target.value));
          onChange?.(event);
        }}
        {...props}
      />
    );
  }),
}));

vi.mock('../connection/QBClientProvider', () => ({
  useQBClient: () => ({
    serverId: 'server-1',
    sessionGeneration: mocks.sessionGeneration,
    isConnected: true,
    capabilities: { supportsSpeedLimitsApi: mocks.supportsSpeedLimitsApi },
  }),
}));

vi.mock('../windows/dialogs/dialogHostWindow', () => ({
  dismissDialogWindow: mocks.dismissDialogWindow,
}));

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('TransferLimitDialogScreen', () => {
  beforeEach(() => {
    mocks.searchParams = new URLSearchParams();
    mocks.setTitle.mockClear();
    mocks.dismissDialogWindow.mockClear();
    mocks.getDownloadLimit.mockResolvedValue({ limit: 50 * 1024 });
    mocks.getUploadLimit.mockResolvedValue({ limit: 100 * 1024 });
    mocks.getDownloadLimit.mockClear();
    mocks.getUploadLimit.mockClear();
    mocks.setDownloadLimit.mockClear();
    mocks.setUploadLimit.mockClear();
    mocks.setPreferences.mockClear();
    mocks.supportsSpeedLimitsApi = false;
    mocks.sessionGeneration = 42;
    mocks.getSpeedLimits.mockReset().mockResolvedValue({
      limits: { dl_limit: 1500, up_limit: 0, alt_dl_limit: 10 * 1024, alt_up_limit: 1234567 },
    });
    mocks.setSpeedLimits.mockReset().mockResolvedValue({ success: true });
  });

  afterEach(() => {
    cleanup();
  });

  it('submits combined global download and upload limits as bytes per second', async () => {
    mocks.searchParams = new URLSearchParams({ mode: 'combined' });

    const { container, getByText } = render(<TransferLimitDialogScreen />);
    await act(async () => {
      await delay(0);
    });

    const inputs = Array.from(container.querySelectorAll('input')) as HTMLInputElement[];
    expect(inputs).toHaveLength(2);
    expect(inputs[0].value).toBe('50');
    expect(inputs[1].value).toBe('100');

    fireEvent.change(inputs[0], { target: { value: '2048' } });
    fireEvent.change(inputs[1], { target: { value: '4096' } });
    await act(async () => {
      fireEvent.click(getByText('Set'));
    });

    expect(mocks.setDownloadLimit).toHaveBeenCalledWith(2048 * 1024);
    expect(mocks.setUploadLimit).toHaveBeenCalledWith(4096 * 1024);
    expect(mocks.setPreferences).not.toHaveBeenCalled();
    expect(mocks.dismissDialogWindow).toHaveBeenCalledTimes(1);
  });

  function expectLegacySaveBlocked(view: ReturnType<typeof render>) {
    expect(view.queryByRole('spinbutton')).toBeNull();
    const set = view.getByRole('button', { name: 'Set' });
    expect(set.hasAttribute('disabled')).toBe(true);
    fireEvent.click(set);
    fireEvent.keyDown(set, { key: 'Enter' });
    expect(mocks.setDownloadLimit).not.toHaveBeenCalled();
    expect(mocks.setUploadLimit).not.toHaveBeenCalled();
    expect(mocks.dismissDialogWindow).not.toHaveBeenCalled();
  }

  it('blocks Set and Enter when one legacy limit fails to load', async () => {
    mocks.searchParams = new URLSearchParams({ mode: 'combined' });
    mocks.getDownloadLimit.mockRejectedValueOnce(new Error('offline'));
    const view = render(<TransferLimitDialogScreen />);

    await view.findByText('Could not load speed limits. Close and try again.');
    expectLegacySaveBlocked(view);
  });

  it('blocks stale legacy edits until both limits load for the new session', async () => {
    mocks.searchParams = new URLSearchParams({ mode: 'combined' });
    const view = render(<TransferLimitDialogScreen />);
    fireEvent.change(await view.findByDisplayValue('50'), { target: { value: '12' } });

    let finish!: (value: { limit: number }) => void;
    mocks.getUploadLimit.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    mocks.sessionGeneration++;
    view.rerender(<TransferLimitDialogScreen />);

    expect(view.getByText('Working…')).toBeTruthy();
    expectLegacySaveBlocked(view);

    await act(async () => finish({ limit: 0 }));
    await act(async () => { fireEvent.keyDown(view.getByDisplayValue('0'), { key: 'Enter' }); });
    expect(mocks.setDownloadLimit).toHaveBeenCalledExactlyOnceWith(50 * 1024);
    expect(mocks.setUploadLimit).toHaveBeenCalledExactlyOnceWith(0);
  });

  it('keeps single-direction global upload submission on the upload setter only', async () => {
    mocks.searchParams = new URLSearchParams({
      mode: 'single',
      direction: 'upload',
      value: String(256 * 1024),
      isAltSpeed: '0',
    });

    const { container, getByText } = render(<TransferLimitDialogScreen />);
    const input = container.querySelector('input') as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(input.value).toBe('256');

    fireEvent.change(input!, { target: { value: '512' } });
    await act(async () => {
      fireEvent.click(getByText('Set'));
    });

    expect(mocks.setDownloadLimit).not.toHaveBeenCalled();
    expect(mocks.setUploadLimit).toHaveBeenCalledWith(512 * 1024);
    expect(mocks.setPreferences).not.toHaveBeenCalled();
    expect(mocks.dismissDialogWindow).toHaveBeenCalledTimes(1);
  });

  it('writes only the alternative preference key, without touching the transfer endpoints', async () => {
    mocks.searchParams = new URLSearchParams({
      direction: 'download',
      value: String(256 * 1024),
      isAltSpeed: '1',
    });

    const { getByText } = render(<TransferLimitDialogScreen />);
    await act(async () => {
      fireEvent.click(getByText('Set'));
    });

    expect(mocks.setPreferences).toHaveBeenCalledWith({ alt_dl_limit: 256 * 1024 });
    expect(mocks.setDownloadLimit).not.toHaveBeenCalled();
    expect(mocks.setUploadLimit).not.toHaveBeenCalled();
  });

  it('keeps the dialog open with an error when one combined write fails', async () => {
    mocks.searchParams = new URLSearchParams({ mode: 'combined' });
    mocks.setUploadLimit.mockRejectedValueOnce(new Error('upload failed'));

    const { getByText } = render(<TransferLimitDialogScreen />);
    await act(async () => {
      await delay(0);
    });
    await act(async () => {
      fireEvent.click(getByText('Set'));
    });

    expect(mocks.setDownloadLimit).toHaveBeenCalledWith(50 * 1024);
    expect(getByText('Could not update speed limits. Try again.')).toBeTruthy();
    expect(mocks.dismissDialogWindow).not.toHaveBeenCalled();
  });

  async function renderAllLimits() {
    mocks.supportsSpeedLimitsApi = true;
    mocks.searchParams = new URLSearchParams({ mode: 'combined' });
    const client = new QueryClient();
    const tree = () => (
      <QueryClientProvider client={client}>
        <TransferLimitDialogScreen />
      </QueryClientProvider>
    );
    const view = render(tree());
    await act(() => delay(10));
    const input = (name: 'Download' | 'Upload', group: 0 | 1) =>
      view.getAllByLabelText(name)[group] as HTMLInputElement;
    const submit = () => act(async () => {
      fireEvent.click(view.getByText('Set'));
      await delay(10);
    });
    return { ...view, input, submit, rerenderScreen: () => view.rerender(tree()) };
  }

  it('saves all four limits, keeping untouched values exact and 0 as unlimited', async () => {
    const { input, submit } = await renderAllLimits();
    expect(input('Download', 0).value).toBe('1.465');
    expect(input('Upload', 1).value).toBe('1205.632');

    fireEvent.change(input('Upload', 0), { target: { value: '2' } });
    fireEvent.change(input('Download', 1), { target: { value: '0' } });
    await submit();

    expect(mocks.setSpeedLimits).toHaveBeenCalledWith(
      { dl_limit: 1500, up_limit: 2048, alt_dl_limit: 0, alt_up_limit: 1234567 },
      42,
    );
    expect(mocks.getDownloadLimit).not.toHaveBeenCalled();
    expect(mocks.setDownloadLimit).not.toHaveBeenCalled();
    expect(mocks.setPreferences).not.toHaveBeenCalled();
    expect(mocks.dismissDialogWindow).toHaveBeenCalledTimes(1);
  });

  it('keeps the edits when the save fails', async () => {
    mocks.setSpeedLimits.mockRejectedValue(new Error('nope'));
    const { input, submit, getByText } = await renderAllLimits();
    fireEvent.change(input('Upload', 0), { target: { value: '2' } });
    await submit();

    expect(getByText('Could not update speed limits. Try again.')).toBeTruthy();
    expect(input('Upload', 0).value).toBe('2');
    expect(mocks.setSpeedLimits).toHaveBeenCalledTimes(1);
    expect(mocks.dismissDialogWindow).not.toHaveBeenCalled();
  });

  it('cannot save when the limits could not be read', async () => {
    mocks.getSpeedLimits.mockRejectedValue(new Error('offline'));
    const { submit, getByText, container } = await renderAllLimits();
    await submit();

    expect(getByText('Could not load speed limits. Close and try again.')).toBeTruthy();
    expect(container.querySelector('input')).toBeNull();
    expect(mocks.setSpeedLimits).not.toHaveBeenCalled();
  });

  it('drops edits and reloads when the session changes', async () => {
    const { input, submit, rerenderScreen } = await renderAllLimits();
    fireEvent.change(input('Upload', 0), { target: { value: '2' } });
    mocks.sessionGeneration = 43;
    act(() => rerenderScreen());
    await act(() => delay(10));
    await submit();

    expect(mocks.getSpeedLimits).toHaveBeenCalledTimes(2);
    expect(mocks.setSpeedLimits).toHaveBeenCalledWith(
      { dl_limit: 1500, up_limit: 0, alt_dl_limit: 10 * 1024, alt_up_limit: 1234567 },
      43,
    );
  });
});
