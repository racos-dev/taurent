import { act, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LANGUAGE_PREFERENCE_STORAGE_KEY,
  LocalizationProvider,
  initializeLocalization,
  resetLocalizationForTests,
} from '@taurent/shared/i18n';
import { reportOperationFailure } from './operationFailureReporter';
import { useOperationNotifications, type UseOperationNotificationsOptions } from './useOperationNotifications';

function NotificationProbe(options: UseOperationNotificationsOptions) {
  useOperationNotifications(options);
  return null;
}

describe('useOperationNotifications localization', () => {
  beforeEach(async () => {
    localStorage.clear();
    localStorage.setItem(LANGUAGE_PREFERENCE_STORAGE_KEY, 'ro');
    resetLocalizationForTests();
    await initializeLocalization();
  });

  it('shows localized semantic summaries without leaking raw backend details', async () => {
    const notify = vi.fn();
    render(
      <LocalizationProvider>
        <NotificationProbe notify={notify} />
      </LocalizationProvider>,
    );

    act(() => {
      reportOperationFailure({
        operation: 'unclassified-operation',
        error: new Error('raw backend diagnostic sentinel'),
      });
      reportOperationFailure({
        operation: 'another-operation',
        error: new Error('ECONNREFUSED'),
      });
    });

    await waitFor(() => expect(notify).toHaveBeenCalledTimes(2));
    expect(notify).toHaveBeenNthCalledWith(1, 'Ceva nu a funcționat. Încearcă din nou.');
    expect(notify).toHaveBeenNthCalledWith(
      2,
      'Serverul nu poate fi contactat. Verifică adresa și conexiunea la rețea.',
    );
    expect(notify.mock.calls.flat().join(' ')).not.toContain('raw backend diagnostic sentinel');
  });

  it.each<[string, () => Promise<boolean>, number]>([
    ['succeeds', async () => true, 0],
    ['is denied', async () => false, 1],
    ['rejects', () => Promise.reject(new Error('failed')), 1],
  ])('routes background failures when native delivery %s', async (_result, send, toastCount) => {
    const toast = vi.fn();
    const native = vi.fn(send);
    render(
      <LocalizationProvider>
        <NotificationProbe toast={toast} native={native} isForeground={() => false} />
      </LocalizationProvider>,
    );

    await act(async () => {
      reportOperationFailure({ operation: 'session-health-check:1', error: new Error('offline') });
    });

    const message = 'Verificarea conexiunii a eșuat. Taurent va continua să încerce.';
    expect(native).toHaveBeenCalledWith(expect.objectContaining({ title: 'Taurent', body: message }));
    expect(toast).toHaveBeenCalledTimes(toastCount);
    if (toastCount) expect(toast).toHaveBeenCalledWith(message);
  });
});
