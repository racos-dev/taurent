import { useEffect } from 'react';
import { classifyError } from '@taurent/shared/utils/error';
import { useTaurentTranslation, type TaurentTFunction } from '@taurent/shared/i18n';
import { subscribeOperationFailures } from './operationFailureReporter';

export interface OperationNotificationPayload {
  operation: string;
  message: string;
  title: string;
  body: string;
}

export interface UseOperationNotificationsOptions {
  notify?: (message: string) => void;
  toast?: (message: string) => void;
  native?: (payload: OperationNotificationPayload) => Promise<boolean | void> | boolean | void;
  isForeground?: () => boolean;
}

const NATIVE_NOTIFICATION_OPERATIONS = [
  'session-health-check:',
  'session-retry:',
  'session-disconnect:',
  'session-disconnected',
  'session-error:',
] as const;

function getDefaultForegroundState(): boolean {
  if (typeof document === 'undefined') {
    return true;
  }

  return document.visibilityState === 'visible' && document.hasFocus();
}

function shouldUseNativeNotification(operation: string): boolean {
  return NATIVE_NOTIFICATION_OPERATIONS.some((prefix) => operation.startsWith(prefix));
}

function localizedError(error: unknown, context: string | undefined, t: TaurentTFunction): string {
  const category = classifyError(error);
  if (category !== 'unknown') return t(category, { ns: 'errors' });
  if (context) return t(context, { ns: 'errors' });
  return t('unknown', { ns: 'errors' });
}

function formatOperationFailure(operation: string, error: unknown, t: TaurentTFunction): string {
  if (operation.startsWith('session-health-check:')) {
    return t('healthCheck', { ns: 'errors' });
  }
  if (operation.startsWith('session-retry:')) {
    return t('reconnect', { ns: 'errors' });
  }
  if (operation.startsWith('session-disconnect:') || operation === 'session-disconnected') {
    return localizedError(error, 'connection', t);
  }
  if (operation.startsWith('session-error:')) {
    return localizedError(error, 'connection', t);
  }
  if (operation.startsWith('server-switch:')) {
    return localizedError(error, 'serverSwitch', t);
  }
  if (operation === 'native-menu-sync') {
    return localizedError(error, 'nativeMenu', t);
  }
  return localizedError(error, undefined, t);
}

export function useOperationNotifications({
  notify,
  toast,
  native,
  isForeground = getDefaultForegroundState,
}: UseOperationNotificationsOptions) {
  const { t } = useTaurentTranslation('errors');
  const toastNotify = toast ?? notify;

  useEffect(() => {
    return subscribeOperationFailures(async ({ operation, error }) => {
      const message = formatOperationFailure(operation, error, t);
      if (native && shouldUseNativeNotification(operation) && !isForeground()) {
        try {
          const sent = await native({ operation, message, title: 'Taurent', body: message });
          if (sent !== false) return;
        } catch {
          // Fall back to the same localized toast when native delivery fails.
        }
      }
      toastNotify?.(message);
    });
  }, [isForeground, native, t, toastNotify]);
}
